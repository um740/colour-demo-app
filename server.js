const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const users = {};
let currentPeriod = 2026101;
let timeLeft = 30;
let currentPicks = [];
const history = [];
const signalLog = [];

const multipliers = { Green: 2, Violet: 3, Red: 2 };

function getColorFromNumber(num) {
  if (num === 0 || num === 5) return 'Violet';
  return num % 2 === 0 ? 'Red' : 'Green';
}

function generateSmartPrediction() {
  if (history.length < 3) {
    const initNum = Math.floor(Math.random() * 10);
    return {
      color: getColorFromNumber(initNum),
      number: initNum,
      confidence: 68,
      strategy: 'Initial Baseline Scan',
      recentHits: signalLog.filter(Boolean).length,
      recentTotal: signalLog.length
    };
  }

  const recent = history.slice(0, 10);
  const counts = { Green: 0, Red: 0, Violet: 0 };
  const numFreq = Array(10).fill(0);

  recent.forEach((item) => {
    counts[item.color]++;
    numFreq[item.number]++;
  });

  let predictedColor = 'Green';
  let strategy = 'Frequency Gap Analysis';

  if (
    recent[0].color === recent[1].color &&
    recent[1].color === recent[2].color
  ) {
    predictedColor = recent[0].color === 'Green' ? 'Red' : 'Green';
    strategy = '3x Streak Break Signal';
  } else {
    const sortedColors = Object.entries(counts).sort((a, b) => a[1] - b[1]);
    predictedColor =
      sortedColors[0][0] === 'Violet' ? sortedColors[1][0] : sortedColors[0][0];
    strategy = 'Frequency Gap Analysis';
  }

  const candidateNumbers = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(
    (n) => getColorFromNumber(n) === predictedColor
  );
  candidateNumbers.sort((a, b) => numFreq[a] - numFreq[b]);
  const predictedNumber = candidateNumbers[0];

  const lastFive = signalLog.slice(0, 5);
  const hits = lastFive.filter((s) => s === true).length;
  const confidence = lastFive.length > 0 ? Math.min(95, 60 + hits * 7) : 72;

  return {
    color: predictedColor,
    number: predictedNumber,
    confidence,
    strategy,
    recentHits: hits,
    recentTotal: lastFive.length
  };
}

let activeSignal = generateSmartPrediction();

io.on('connection', (socket) => {
  socket.on('register', (username) => {
    const cleanName = String(username || '').trim();
    if (!cleanName) {
      return socket.emit('errorMsg', 'Please enter a valid username.');
    }
    if (!users[cleanName]) {
      users[cleanName] = { balance: 1000 };
    }
    socket.username = cleanName;
    socket.emit('init', {
      username: cleanName,
      balance: users[cleanName].balance,
      period: currentPeriod,
      timeLeft,
      history,
      signal: activeSignal
    });
  });

  socket.on('placePick', ({ color, amount }) => {
    const user = users[socket.username];
    const numericAmount = Number(amount);

    if (!user || timeLeft <= 5) {
      return socket.emit('errorMsg', 'Entries are locked in the final 5 seconds.');
    }
    if (
      !multipliers[color] ||
      Number.isNaN(numericAmount) ||
      numericAmount <= 0 ||
      numericAmount > user.balance
    ) {
      return socket.emit('errorMsg', 'Invalid amount or insufficient balance.');
    }

    user.balance -= numericAmount;
    currentPicks.push({
      socketId: socket.id,
      username: socket.username,
      color,
      amount: numericAmount
    });

    socket.emit('balanceUpdate', user.balance);
    socket.emit(
      'statusMsg',
      `Locked ${numericAmount} pts on ${color} for Period #${currentPeriod}.`
    );
  });

  socket.on('getAdminData', () => {
    socket.emit('adminData', {
      users,
      signalLog,
      activeSignal,
      history
    });
  });

  socket.on('adminAddPoints', ({ targetUser, points }) => {
    const numericPoints = Number(points);
    if (users[targetUser] && !Number.isNaN(numericPoints) && numericPoints > 0) {
      users[targetUser].balance += numericPoints;
      io.emit('adminNotice', `Added ${numericPoints} points to ${targetUser}.`);
    } else {
      socket.emit('errorMsg', 'User not found or invalid point value.');
    }
  });
});

setInterval(() => {
  timeLeft -= 1;
  io.emit('tick', { timeLeft, period: currentPeriod });

  if (timeLeft <= 0) {
    const resultNumber = Math.floor(Math.random() * 10);
    const resultColor = getColorFromNumber(resultNumber);

    const isHit = activeSignal.color === resultColor;
    signalLog.unshift(isHit);
    if (signalLog.length > 5) signalLog.pop();

    history.unshift({
      period: currentPeriod,
      color: resultColor,
      number: resultNumber,
      predictedColor: activeSignal.color,
      predictedNumber: activeSignal.number,
      isHit
    });
    if (history.length > 15) history.pop();

    currentPicks.forEach((pick) => {
      if (pick.color === resultColor && users[pick.username]) {
        const winAmount = pick.amount * multipliers[resultColor];
        users[pick.username].balance += winAmount;
        io.to(pick.socketId).emit('balanceUpdate', users[pick.username].balance);
        io.to(pick.socketId).emit(
          'statusMsg',
          `Result: ${resultColor} (${resultNumber}). You won ${winAmount} pts!`
        );
      } else {
        io.to(pick.socketId).emit(
          'statusMsg',
          `Result: ${resultColor} (${resultNumber}). Better luck next round.`
        );
      }
    });

    currentPicks = [];
    currentPeriod += 1;
    timeLeft = 30;
    activeSignal = generateSmartPrediction();

    io.emit('roundResult', {
      history,
      nextPeriod: currentPeriod,
      signal: activeSignal
    });
  }
}, 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
        
