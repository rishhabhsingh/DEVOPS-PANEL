const express = require('express');
const mongoose = require('mongoose');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const { createServer } = require('http');
const { Server } = require('socket.io');
const { startProxy } = require('./proxy');
const importRoutes = require('./routes/import');
const projectRoutes = require('./routes/projects');
const webhookRoutes = require('./routes/webhooks');
const systemRoutes = require('./routes/system');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const { router: repoRoutes } = require('./routes/repos');
const deployRoutes = require('./routes/deploy');
const envVarRoutes = require('./routes/envvars');
const aiRoutes = require('./routes/ai');

const app = express();
const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
    credentials: true,
    methods: ['GET', 'POST']
  },
  transports: ['websocket', 'polling']
});

app.set('io', io);
app.use('/webhooks', webhookRoutes);
app.use(express.json());
app.use(cookieParser());
app.use(cors({
  origin: ['http://localhost:5173', 'http://127.0.0.1:5173'],
  credentials: true
}));

app.use('/auth', authRoutes);
app.use('/repos', repoRoutes);
app.use('/deploy', deployRoutes);
app.use('/envvars', envVarRoutes);
app.use('/ai', aiRoutes);
app.use('/import', importRoutes);
app.use('/projects', projectRoutes);
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    mongodb: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
  });
});
app.use('/system', systemRoutes);

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('watch:deployment', (deploymentId) => {
    socket.join(`deployment:${deploymentId}`);
    console.log(`Client watching deployment: ${deploymentId}`);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

const start = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('MongoDB connected');
    startProxy(8080);
    httpServer.listen(process.env.PORT || 4000, () => {
      console.log(`Backend running on port ${process.env.PORT || 4000}`);
    });
  } catch (err) {
    console.error('Startup failed:', err.message);
    process.exit(1);
  }
};

start();