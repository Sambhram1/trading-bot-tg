require('dotenv').config();
const { Telegraf, session } = require('telegraf');
const mongoose = require('mongoose');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const winston = require('winston');

// Import modules
const botHandlers = require('./bot/handlers');
const web3Service = require('./web3/web3Service');
const twitterService = require('./twitter/twitterService');
const dbModels = require('./db/models');
const { initializeDatabase } = require('./db/connection');
const tradeMonitor = require('./web3/tradeMonitor');
const tweetMonitor = require('./twitter/tweetMonitor');
const subscriptionManager = require('./services/subscriptionManager');

// Configure logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'copy-trading-bot' },
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});

class CopyTradingBot {
  constructor() {
    this.bot = null;
    this.app = express();
    this.isRunning = false;
  }

  async initialize() {
    try {
      logger.info('🚀 Initializing Copy Trading Bot...');

      // Initialize database
      await initializeDatabase();
      logger.info('✅ Database connected');

      // Initialize Telegram bot
      this.bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);
      this.bot.use(session());
      
      // Setup bot handlers
      botHandlers.setupHandlers(this.bot);
      logger.info('✅ Telegram bot initialized');

      // Initialize Web3 services
      await web3Service.initialize();
      logger.info('✅ Web3 services initialized');

      // Initialize Twitter service
      if (process.env.ENABLE_TWEET_MONITORING === 'true') {
        await twitterService.initialize();
        logger.info('✅ Twitter service initialized');
      }

      // Setup Express server
      this.setupServer();
      logger.info('✅ Express server configured');

      return true;
    } catch (error) {
      logger.error('❌ Failed to initialize bot:', error);
      throw error;
    }
  }

  setupServer() {
    // Middleware
    this.app.use(helmet());
    this.app.use(cors());
    this.app.use(express.json());

    // Health check endpoint
    this.app.get('/health', (req, res) => {
      res.json({ 
        status: 'ok', 
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
      });
    });

    // Webhook endpoint for Telegram
    if (process.env.TELEGRAM_WEBHOOK_URL) {
      this.app.use('/webhook', this.bot.webhookCallback('/webhook'));
    }

    // API routes
    this.app.get('/api/stats', async (req, res) => {
      try {
        const stats = await this.getSystemStats();
        res.json(stats);
      } catch (error) {
        logger.error('Failed to get stats:', error);
        res.status(500).json({ error: 'Internal server error' });
      }
    });
  }

  async start() {
    try {
      if (this.isRunning) {
        logger.warn('Bot is already running');
        return;
      }

      await this.initialize();

      // Start monitoring services
      if (process.env.ENABLE_TRADE_MONITORING === 'true') {
        tradeMonitor.start();
        logger.info('✅ Trade monitoring started');
      }

      if (process.env.ENABLE_TWEET_MONITORING === 'true') {
        tweetMonitor.start();
        logger.info('✅ Tweet monitoring started');
      }

      // Start subscription manager
      subscriptionManager.start();
      logger.info('✅ Subscription manager started');

      // Start Telegram bot
      if (process.env.TELEGRAM_WEBHOOK_URL) {
        await this.bot.telegram.setWebhook(process.env.TELEGRAM_WEBHOOK_URL);
        logger.info('✅ Webhook set for Telegram bot');
      } else {
        this.bot.launch();
        logger.info('✅ Telegram bot started with polling');
      }

      // Start Express server
      const port = process.env.PORT || 3000;
      this.app.listen(port, () => {
        logger.info(`✅ Server running on port ${port}`);
      });

      this.isRunning = true;
      logger.info('🎉 Copy Trading Bot is fully operational!');

      // Setup graceful shutdown
      this.setupGracefulShutdown();

    } catch (error) {
      logger.error('❌ Failed to start bot:', error);
      process.exit(1);
    }
  }

  async stop() {
    try {
      logger.info('🛑 Shutting down Copy Trading Bot...');
      
      this.isRunning = false;
      
      // Stop monitoring services
      tradeMonitor.stop();
      tweetMonitor.stop();
      subscriptionManager.stop();
      
      // Stop Telegram bot
      this.bot.stop();
      
      // Close database connection
      await mongoose.connection.close();
      
      logger.info('✅ Bot shutdown complete');
    } catch (error) {
      logger.error('❌ Error during shutdown:', error);
    }
  }

  setupGracefulShutdown() {
    // Handle process termination
    process.once('SIGINT', () => this.stop());
    process.once('SIGTERM', () => this.stop());
    
    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught Exception:', error);
      this.stop();
    });
    
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
      this.stop();
    });
  }

  async getSystemStats() {
    const User = require('./db/models/User');
    const Trade = require('./db/models/Trade');
    
    const [userCount, tradeCount] = await Promise.all([
      User.countDocuments(),
      Trade.countDocuments()
    ]);

    return {
      users: userCount,
      trades: tradeCount,
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      version: require('../package.json').version,
      environment: process.env.NODE_ENV
    };
  }
}

// Initialize and start the bot
const bot = new CopyTradingBot();

if (require.main === module) {
  bot.start().catch(error => {
    console.error('Failed to start bot:', error);
    process.exit(1);
  });
}

module.exports = bot;