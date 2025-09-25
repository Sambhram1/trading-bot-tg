require('dotenv').config({ path: '.env.solana' });
const mongoose = require('mongoose');
const TelegramBot = require('./bot/telegramBot-solana');
const solanaService = require('./solana/solanaService');
const jupiterService = require('./trade/jupiterService');
const pumpFunMonitor = require('./solana/pumpFunMonitor');
const copyTradingEngine = require('./trade/copyTradingEngine');
const winston = require('winston');
const fs = require('fs');
const path = require('path');

// Ensure logs directory exists
const logsDir = path.join(__dirname, '..', 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// Configure logging
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      )
    })
  ]
});

class SolanaCopyTradingBot {
  constructor() {
    this.telegramBot = null;
    this.isInitialized = false;
    this.startupTime = new Date();
  }

  async initialize() {
    try {
      logger.info('🚀 Starting Solana Pump.fun Copy Trading Bot...');

      // Validate environment variables
      this.validateEnvironment();

      // Connect to MongoDB
      await this.connectDatabase();

      // Initialize Solana services
      await this.initializeServices();

      // Start monitoring services
      await this.startMonitoring();

      // Initialize Telegram bot
      await this.initializeTelegramBot();

      this.isInitialized = true;
      logger.info(`✅ Solana Copy Trading Bot initialized successfully in ${Date.now() - this.startupTime.getTime()}ms`);

      // Log system status
      await this.logSystemStatus();

    } catch (error) {
      logger.error('❌ Failed to initialize bot:', error);
      throw error;
    }
  }

  validateEnvironment() {
    const requiredEnvVars = [
      'MONGODB_URI',
      'TELEGRAM_BOT_TOKEN',
      'SOLANA_RPC_URL',
      'PUMP_FUN_PROGRAM_ID'
    ];

    const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);
    
    if (missingVars.length > 0) {
      throw new Error(`Missing required environment variables: ${missingVars.join(', ')}`);
    }

    logger.info('✅ Environment variables validated');
  }

  async connectDatabase() {
    try {
      await mongoose.connect(process.env.MONGODB_URI, {
        useNewUrlParser: true,
        useUnifiedTopology: true,
      });

      // Test the connection
      await mongoose.connection.db.admin().ping();
      logger.info('✅ Connected to MongoDB');

    } catch (error) {
      logger.error('❌ MongoDB connection failed:', error);
      throw error;
    }
  }

  async initializeServices() {
    try {
      logger.info('🔧 Initializing Solana services...');

      // Initialize Solana service first
      await solanaService.initialize();
      logger.info('✅ Solana service initialized');

      // Test Solana connection
      const slot = await solanaService.getCurrentSlot();
      logger.info(`📡 Connected to Solana (Current slot: ${slot})`);

      // Initialize Jupiter service
      await jupiterService.initialize();
      logger.info('✅ Jupiter DEX service initialized');

    } catch (error) {
      logger.error('❌ Service initialization failed:', error);
      throw error;
    }
  }

  async startMonitoring() {
    try {
      logger.info('👀 Starting monitoring services...');

      // Start copy trading engine first
      await copyTradingEngine.start();
      logger.info('✅ Copy trading engine started');

      // Start Pump.fun monitoring
      await pumpFunMonitor.start();
      logger.info('✅ Pump.fun monitoring started');

    } catch (error) {
      logger.error('❌ Failed to start monitoring services:', error);
      throw error;
    }
  }

  async initializeTelegramBot() {
    try {
      logger.info('🤖 Starting Telegram bot...');

      this.telegramBot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN);
      this.telegramBot.launch();
      
      logger.info('✅ Telegram bot started successfully');

    } catch (error) {
      logger.error('❌ Telegram bot initialization failed:', error);
      throw error;
    }
  }

  async logSystemStatus() {
    try {
      const status = this.getStatus();
      
      logger.info('📊 System Status:', {
        initialized: status.initialized,
        uptime: status.uptime,
        services: Object.keys(status.services).map(service => ({
          service,
          status: status.services[service]
        }))
      });

      // Log monitoring stats
      const monitoringStatus = pumpFunMonitor.getMonitoringStatus();
      logger.info(`👥 Monitoring ${monitoringStatus.monitoredWallets.length} wallets`);
      
      const engineStatus = copyTradingEngine.getStatus();
      logger.info(`🔄 ${engineStatus.activeUsers} active copy traders`);

    } catch (error) {
      logger.error('Error logging system status:', error);
    }
  }

  async stop() {
    logger.info('🛑 Shutting down Solana Copy Trading Bot...');

    try {
      // Stop Telegram bot
      if (this.telegramBot) {
        this.telegramBot.bot.stop();
        logger.info('✅ Telegram bot stopped');
      }

      // Stop copy trading engine
      copyTradingEngine.stop();
      logger.info('✅ Copy trading engine stopped');

      // Stop Pump.fun monitoring
      pumpFunMonitor.stop();
      logger.info('✅ Pump.fun monitoring stopped');

      // Close database connection
      await mongoose.connection.close();
      logger.info('✅ Database connection closed');

      logger.info('✅ Bot shutdown completed successfully');

    } catch (error) {
      logger.error('❌ Error during shutdown:', error);
    }
  }

  getStatus() {
    const uptime = Date.now() - this.startupTime.getTime();
    
    return {
      initialized: this.isInitialized,
      startupTime: this.startupTime,
      uptime: Math.floor(uptime / 1000), // seconds
      services: {
        solana: solanaService.getStatus ? solanaService.getStatus() : { connected: true },
        jupiter: jupiterService.getStatus(),
        copyEngine: copyTradingEngine.getStatus(),
        pumpFunMonitor: pumpFunMonitor.getMonitoringStatus(),
        telegram: this.telegramBot ? { active: true } : { active: false },
        database: mongoose.connection.readyState === 1 ? { connected: true } : { connected: false }
      },
      memory: process.memoryUsage(),
      environment: {
        nodeVersion: process.version,
        platform: process.platform,
        pid: process.pid
      }
    };
  }

  async healthCheck() {
    try {
      const status = this.getStatus();
      
      // Check critical services
      const criticalServices = ['solana', 'jupiter', 'copyEngine', 'database'];
      const healthyServices = criticalServices.filter(service => {
        const serviceStatus = status.services[service];
        return serviceStatus && (serviceStatus.connected || serviceStatus.initialized || serviceStatus.isActive);
      });

      const isHealthy = healthyServices.length === criticalServices.length;
      
      return {
        healthy: isHealthy,
        timestamp: new Date(),
        uptime: status.uptime,
        services: status.services,
        criticalServicesHealthy: `${healthyServices.length}/${criticalServices.length}`
      };

    } catch (error) {
      logger.error('Health check failed:', error);
      return {
        healthy: false,
        error: error.message,
        timestamp: new Date()
      };
    }
  }
}

// Create bot instance
const bot = new SolanaCopyTradingBot();

async function main() {
  try {
    // Initialize the bot
    await bot.initialize();
    
    // Set up periodic health checks
    setInterval(async () => {
      try {
        const health = await bot.healthCheck();
        if (!health.healthy) {
          logger.warn('⚠️ Health check failed:', health);
        }
      } catch (error) {
        logger.error('Health check error:', error);
      }
    }, 60000); // Check every minute

    // Graceful shutdown handlers
    const gracefulShutdown = async (signal) => {
      logger.info(`📥 Received ${signal}, initiating graceful shutdown...`);
      try {
        await bot.stop();
        logger.info('👋 Shutdown completed successfully');
        process.exit(0);
      } catch (error) {
        logger.error('❌ Error during shutdown:', error);
        process.exit(1);
      }
    };

    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

    // Error handlers
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('🚨 Unhandled Rejection at:', promise, 'reason:', reason);
      // Don't exit on unhandled rejection, just log it
    });

    process.on('uncaughtException', (error) => {
      logger.error('🚨 Uncaught Exception:', error);
      // Exit on uncaught exception as it might leave the process in an undefined state
      process.exit(1);
    });

    logger.info('🎉 Solana Pump.fun Copy Trading Bot is now running!');
    logger.info('📱 Users can start the bot by messaging /start');

  } catch (error) {
    logger.error('💥 Failed to start bot:', error);
    process.exit(1);
  }
}

// Only run if this file is executed directly
if (require.main === module) {
  main().catch(console.error);
}

module.exports = bot;