const twitterService = require('./twitterService');
const { Trader, Tweet, User } = require('../db/models');
const winston = require('winston');
const EventEmitter = require('events');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class TweetMonitor extends EventEmitter {
  constructor() {
    super();
    this.isMonitoring = false;
    this.monitoredTraders = new Map();
    this.checkInterval = null;
    this.lastTweetIds = new Map();
  }

  async start() {
    if (this.isMonitoring) {
      logger.warn('Tweet monitor is already running');
      return;
    }

    try {
      // Get all traders with Twitter handles
      const traders = await Trader.find({
        twitterHandle: { $exists: true, $ne: null },
        isActive: true
      });

      // Initialize monitoring for each trader
      for (const trader of traders) {
        await this.addTraderToMonitoring(trader);
      }

      // Start periodic checking
      this.startPeriodicCheck();

      this.isMonitoring = true;
      logger.info(`Started monitoring tweets from ${traders.length} traders`);

    } catch (error) {
      logger.error('Failed to start tweet monitor:', error);
      throw error;
    }
  }

  stop() {
    if (!this.isMonitoring) return;

    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }

    this.monitoredTraders.clear();
    this.lastTweetIds.clear();
    this.isMonitoring = false;

    logger.info('Tweet monitor stopped');
  }

  async addTraderToMonitoring(trader) {
    try {
      if (!trader.twitterHandle) return;

      // Get Twitter user info
      const twitterUser = await twitterService.getUserByUsername(trader.twitterHandle);
      
      if (!twitterUser) {
        logger.warn(`Twitter user not found: ${trader.twitterHandle}`);
        return;
      }

      // Update trader with Twitter user ID
      if (!trader.twitterUserId) {
        trader.twitterUserId = twitterUser.id;
        await trader.save();
      }

      // Get latest tweet ID for this user
      const latestTweets = await twitterService.getUserTweets(twitterUser.id, {
        maxResults: 1,
        excludeReplies: true,
        excludeRetweets: true
      });

      if (latestTweets.data && latestTweets.data.length > 0) {
        this.lastTweetIds.set(trader.twitterUserId, latestTweets.data[0].id);
      }

      this.monitoredTraders.set(trader._id.toString(), {
        trader,
        twitterUserId: twitterUser.id,
        lastCheck: new Date()
      });

      logger.info(`Added trader to tweet monitoring: ${trader.name} (@${trader.twitterHandle})`);

    } catch (error) {
      logger.error(`Failed to add trader ${trader.name} to monitoring:`, error);
    }
  }

  startPeriodicCheck() {
    const interval = parseInt(process.env.TWEET_CHECK_INTERVAL) || 30000; // 30 seconds default

    this.checkInterval = setInterval(async () => {
      try {
        await this.checkForNewTweets();
      } catch (error) {
        logger.error('Error in periodic tweet check:', error);
      }
    }, interval);

    logger.info(`Tweet monitoring interval set to ${interval}ms`);
  }

  async checkForNewTweets() {
    for (const [traderId, monitorData] of this.monitoredTraders) {
      try {
        await this.checkTraderTweets(monitorData);
      } catch (error) {
        logger.error(`Error checking tweets for trader ${traderId}:`, error);
      }

      // Add small delay to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  async checkTraderTweets(monitorData) {
    const { trader, twitterUserId } = monitorData;
    
    try {
      // Get recent tweets since last check
      const options = {
        maxResults: 10,
        excludeReplies: true,
        excludeRetweets: true
      };

      // Add since_id if we have it
      const lastTweetId = this.lastTweetIds.get(twitterUserId);
      if (lastTweetId) {
        options.sinceId = lastTweetId;
      }

      const response = await twitterService.getUserTweets(twitterUserId, options);
      
      if (!response.data || response.data.length === 0) {
        return; // No new tweets
      }

      // Process new tweets
      const newTweets = response.data.reverse(); // Process oldest first
      
      for (const tweet of newTweets) {
        await this.processTweet(tweet, trader);
      }

      // Update last tweet ID
      if (newTweets.length > 0) {
        this.lastTweetIds.set(twitterUserId, newTweets[newTweets.length - 1].id);
      }

      monitorData.lastCheck = new Date();

    } catch (error) {
      logger.error(`Error checking tweets for ${trader.name}:`, error);
    }
  }

  async processTweet(tweetData, trader) {
    try {
      // Check if tweet already exists
      const existingTweet = await Tweet.findOne({ tweetId: tweetData.id });
      if (existingTweet) return;

      // Extract tokens and analyze sentiment
      const detectedTokens = twitterService.extractTokenMentions(tweetData.text);
      const sentiment = twitterService.analyzeSentiment(tweetData.text);

      // Create tweet record
      const tweet = new Tweet({
        tweetId: tweetData.id,
        traderId: trader._id,
        twitterUserId: trader.twitterUserId,
        text: tweetData.text,
        detectedTokens: detectedTokens.map(token => ({
          symbol: token.type === 'symbol' ? token.value : null,
          contractAddress: token.type === 'contract' ? token.value : null,
          confidence: token.confidence
        })),
        engagement: {
          likes: tweetData.public_metrics?.like_count || 0,
          retweets: tweetData.public_metrics?.retweet_count || 0,
          replies: tweetData.public_metrics?.reply_count || 0
        },
        sentiment,
        createdAt: new Date(tweetData.created_at)
      });

      await tweet.save();

      // Emit event for notifications
      this.emit('newTweet', {
        trader,
        tweet: tweet.toObject(),
        tweetData
      });

      logger.info(`New tweet from ${trader.name}: ${detectedTokens.length} tokens detected, sentiment: ${sentiment}`);

    } catch (error) {
      logger.error('Error processing tweet:', error);
    }
  }

  async notifyFollowers(trader, tweet, tweetData) {
    try {
      // Get users following this trader with tweet alerts enabled
      const followers = await User.find({
        'followedTraders.traderId': trader._id,
        'followedTraders.notifications.tweets': true,
        'alertSettings.tweets': true,
        subscriptionTier: 'premium' // Only premium users get tweet alerts
      });

      if (followers.length === 0) return;

      // Format notification message
      const message = twitterService.formatTweetForNotification(tweetData, {
        username: trader.twitterHandle
      });

      // Send notifications (this would integrate with your bot instance)
      this.emit('sendNotifications', {
        users: followers,
        message,
        type: 'tweet'
      });

      // Update tweet with notified users
      tweet.notifiedUsers = followers.map(user => user._id);
      await tweet.save();

      logger.info(`Notified ${followers.length} users about tweet from ${trader.name}`);

    } catch (error) {
      logger.error('Error notifying followers about tweet:', error);
    }
  }

  async addTrader(trader) {
    if (!this.isMonitoring || !trader.twitterHandle) return;

    await this.addTraderToMonitoring(trader);
    logger.info(`Added new trader to tweet monitoring: ${trader.name}`);
  }

  async removeTrader(traderId) {
    const traderIdStr = traderId.toString();
    
    if (this.monitoredTraders.has(traderIdStr)) {
      const monitorData = this.monitoredTraders.get(traderIdStr);
      this.lastTweetIds.delete(monitorData.twitterUserId);
      this.monitoredTraders.delete(traderIdStr);
      
      logger.info(`Removed trader from tweet monitoring: ${traderIdStr}`);
    }
  }

  async updateTraderTwitter(trader) {
    // Remove old monitoring
    await this.removeTrader(trader._id);
    
    // Add new monitoring if Twitter handle exists
    if (trader.twitterHandle) {
      await this.addTrader(trader);
    }
  }

  // Get monitoring statistics
  getMonitoringStatus() {
    const status = {
      isMonitoring: this.isMonitoring,
      tradersMonitored: this.monitoredTraders.size,
      lastTweetIds: this.lastTweetIds.size,
      traders: []
    };

    for (const [traderId, monitorData] of this.monitoredTraders) {
      status.traders.push({
        traderId,
        traderName: monitorData.trader.name,
        twitterHandle: monitorData.trader.twitterHandle,
        lastCheck: monitorData.lastCheck
      });
    }

    return status;
  }

  // Manual tweet check for specific trader
  async checkTraderNow(traderId) {
    const monitorData = this.monitoredTraders.get(traderId.toString());
    
    if (!monitorData) {
      throw new Error('Trader not being monitored');
    }

    await this.checkTraderTweets(monitorData);
    return true;
  }

  // Search for tweets mentioning specific tokens
  async searchTokenMentions(tokens, limit = 20) {
    try {
      const query = tokens.map(token => `$${token}`).join(' OR ');
      
      const results = await twitterService.searchTweets(query, {
        maxResults: limit
      });

      return results.data || [];
    } catch (error) {
      logger.error('Error searching token mentions:', error);
      return [];
    }
  }

  // Get recent tweets from all monitored traders
  async getRecentTweets(limit = 50) {
    try {
      const tweets = await Tweet.find()
        .populate('traderId', 'name twitterHandle')
        .sort({ createdAt: -1 })
        .limit(limit);

      return tweets;
    } catch (error) {
      logger.error('Error getting recent tweets:', error);
      return [];
    }
  }
}

module.exports = new TweetMonitor();