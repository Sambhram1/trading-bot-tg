const { ethers } = require('ethers');
const { User, Subscription } = require('../db/models');
const web3Service = require('../web3/web3Service');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class SubscriptionManager {
  constructor() {
    this.subscriptionContract = null;
    this.isInitialized = false;
    this.checkInterval = null;
  }

  async initialize() {
    try {
      // Initialize subscription contract
      if (process.env.SUBSCRIPTION_CONTRACT_ADDRESS) {
        const provider = web3Service.getProvider('ethereum');
        // Contract ABI would be loaded here
        // this.subscriptionContract = new ethers.Contract(address, abi, provider);
      }

      this.isInitialized = true;
      logger.info('Subscription manager initialized');
      return true;
    } catch (error) {
      logger.error('Failed to initialize subscription manager:', error);
      throw error;
    }
  }

  start() {
    if (!this.isInitialized) {
      this.initialize();
    }

    // Check for expired subscriptions every hour
    this.checkInterval = setInterval(() => {
      this.checkExpiredSubscriptions();
    }, 60 * 60 * 1000);

    logger.info('Subscription manager started');
  }

  stop() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }

    logger.info('Subscription manager stopped');
  }

  async initiatePayment(ctx) {
    try {
      const user = ctx.user;
      const subscriptionPrice = process.env.SUBSCRIPTION_PRICE_USDT || 50;

      // Generate payment address or smart contract interaction
      const paymentAddress = process.env.PAYMENT_WALLET_ADDRESS;
      const usdtAddress = process.env.USDT_ADDRESS;

      const message = `
💎 *Premium Subscription Payment*

*Amount:* $${subscriptionPrice} USDT
*Duration:* 30 days

*Payment Instructions:*
1️⃣ Send exactly ${subscriptionPrice} USDT to:
\`${paymentAddress}\`

2️⃣ Use this reference in memo/note:
\`SUB_${user.telegramId}_${Date.now()}\`

3️⃣ Send transaction hash to confirm payment

⚠️ *Important:*
• Use USDT on Ethereum network
• Include the reference for automatic processing
• Payment expires in 30 minutes

*What you get:*
✅ Auto-copy trades
✅ Twitter alerts  
✅ Advanced analytics
✅ Priority support
      `;

      const keyboard = {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Payment Sent', callback_data: 'payment_sent' },
              { text: '❌ Cancel', callback_data: 'cancel_payment' }
            ]
          ]
        }
      };

      await ctx.reply(message, {
        parse_mode: 'Markdown',
        ...keyboard
      });

      // Store pending payment
      await this.createPendingSubscription(user, subscriptionPrice);

    } catch (error) {
      logger.error('Error initiating payment:', error);
      await ctx.reply('❌ Failed to initiate payment. Please try again.');
    }
  }

  async createPendingSubscription(user, amount) {
    try {
      const subscription = new Subscription({
        userId: user._id,
        tier: 'premium',
        amount,
        currency: 'USDT',
        startDate: new Date(),
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
        isActive: false // Will be activated when payment is confirmed
      });

      await subscription.save();
      return subscription;
    } catch (error) {
      logger.error('Error creating pending subscription:', error);
      throw error;
    }
  }

  async confirmPayment(txHash, userId) {
    try {
      // Verify transaction on blockchain
      const receipt = await web3Service.getTransactionReceipt(txHash, 'ethereum');
      
      if (!receipt || receipt.status !== 1) {
        throw new Error('Transaction failed or not found');
      }

      // Find pending subscription
      const subscription = await Subscription.findOne({
        userId,
        isActive: false
      }).sort({ createdAt: -1 });

      if (!subscription) {
        throw new Error('No pending subscription found');
      }

      // Activate subscription
      subscription.isActive = true;
      subscription.txHash = txHash;
      await subscription.save();

      // Update user
      const user = await User.findById(userId);
      user.subscriptionTier = 'premium';
      user.subscriptionExpiry = subscription.endDate;
      await user.save();

      logger.info(`Subscription activated for user ${userId}, tx: ${txHash}`);
      return true;

    } catch (error) {
      logger.error('Error confirming payment:', error);
      throw error;
    }
  }

  async checkExpiredSubscriptions() {
    try {
      const now = new Date();
      
      // Find expired subscriptions
      const expiredUsers = await User.find({
        subscriptionTier: 'premium',
        subscriptionExpiry: { $lte: now }
      });

      for (const user of expiredUsers) {
        // Downgrade to free tier
        user.subscriptionTier = 'free';
        user.subscriptionExpiry = null;
        
        // Disable copy trading
        user.copyTradingSettings.enabled = false;
        
        await user.save();

        // Deactivate subscription record
        await Subscription.updateOne(
          { userId: user._id, isActive: true },
          { isActive: false }
        );

        logger.info(`Subscription expired for user ${user.telegramId}`);
        
        // You could send a notification here
        this.notifySubscriptionExpired(user);
      }

      if (expiredUsers.length > 0) {
        logger.info(`Processed ${expiredUsers.length} expired subscriptions`);
      }

    } catch (error) {
      logger.error('Error checking expired subscriptions:', error);
    }
  }

  async notifySubscriptionExpired(user) {
    try {
      // This would integrate with your bot instance to send notifications
      const message = `
⚠️ *Subscription Expired*

Your Premium subscription has expired.

*What happens now:*
• Copy trading is disabled
• Twitter alerts are disabled
• You can still view trades

*To continue enjoying premium features:*
Use /subscribe to renew your subscription.
      `;

      // Emit event for bot to handle
      // This would be handled by your main bot instance
      
    } catch (error) {
      logger.error('Error notifying subscription expiry:', error);
    }
  }

  async isUserPremium(userId) {
    try {
      const user = await User.findById(userId);
      
      if (!user || user.subscriptionTier !== 'premium') {
        return false;
      }

      if (!user.subscriptionExpiry || user.subscriptionExpiry <= new Date()) {
        return false;
      }

      return true;
    } catch (error) {
      logger.error('Error checking premium status:', error);
      return false;
    }
  }

  async getUserSubscriptionStatus(userId) {
    try {
      const user = await User.findById(userId);
      const subscription = await Subscription.findOne({ 
        userId, 
        isActive: true 
      }).sort({ createdAt: -1 });

      const isPremium = await this.isUserPremium(userId);
      
      let daysRemaining = 0;
      if (isPremium && user.subscriptionExpiry) {
        daysRemaining = Math.ceil(
          (user.subscriptionExpiry - new Date()) / (1000 * 60 * 60 * 24)
        );
      }

      return {
        tier: user?.subscriptionTier || 'free',
        isPremium,
        expiryDate: user?.subscriptionExpiry,
        daysRemaining,
        subscription: subscription ? {
          startDate: subscription.startDate,
          endDate: subscription.endDate,
          amount: subscription.amount,
          currency: subscription.currency
        } : null
      };

    } catch (error) {
      logger.error('Error getting subscription status:', error);
      return {
        tier: 'free',
        isPremium: false,
        expiryDate: null,
        daysRemaining: 0,
        subscription: null
      };
    }
  }

  async extendSubscription(userId, days) {
    try {
      const user = await User.findById(userId);
      
      if (!user) {
        throw new Error('User not found');
      }

      const currentExpiry = user.subscriptionExpiry || new Date();
      const newExpiry = new Date(Math.max(currentExpiry, new Date()).getTime() + days * 24 * 60 * 60 * 1000);

      user.subscriptionTier = 'premium';
      user.subscriptionExpiry = newExpiry;
      await user.save();

      // Create subscription record
      const subscription = new Subscription({
        userId,
        tier: 'premium',
        amount: 0, // Admin extension
        currency: 'ADMIN',
        startDate: new Date(),
        endDate: newExpiry,
        isActive: true
      });

      await subscription.save();

      logger.info(`Extended subscription for user ${userId} by ${days} days`);
      return true;

    } catch (error) {
      logger.error('Error extending subscription:', error);
      throw error;
    }
  }

  async getSubscriptionStats() {
    try {
      const [totalSubscriptions, activeSubscriptions, revenue] = await Promise.all([
        Subscription.countDocuments(),
        Subscription.countDocuments({ isActive: true }),
        Subscription.aggregate([
          { $match: { isActive: true } },
          { $group: { _id: null, total: { $sum: '$amount' } } }
        ])
      ]);

      const totalRevenue = revenue.length > 0 ? revenue[0].total : 0;

      return {
        totalSubscriptions,
        activeSubscriptions,
        totalRevenue,
        conversionRate: totalSubscriptions > 0 ? 
          (activeSubscriptions / totalSubscriptions * 100).toFixed(2) : 0
      };

    } catch (error) {
      logger.error('Error getting subscription stats:', error);
      return {
        totalSubscriptions: 0,
        activeSubscriptions: 0,
        totalRevenue: 0,
        conversionRate: 0
      };
    }
  }

  // Method to handle crypto payments through smart contract
  async processSmartContractPayment(userAddress, tier = 'premium') {
    try {
      if (!this.subscriptionContract) {
        throw new Error('Subscription contract not initialized');
      }

      // This would interact with the smart contract
      // For now, return mock data
      return {
        success: true,
        message: 'Smart contract payment integration coming soon'
      };

    } catch (error) {
      logger.error('Error processing smart contract payment:', error);
      throw error;
    }
  }
}

module.exports = new SubscriptionManager();