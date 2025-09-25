const { TwitterApi } = require('twitter-api-v2');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class TwitterService {
  constructor() {
    this.client = null;
    this.bearerClient = null;
    this.isInitialized = false;
    this.rateLimitStatus = new Map();
  }

  async initialize() {
    try {
      if (!process.env.TWITTER_BEARER_TOKEN) {
        throw new Error('Twitter Bearer Token not provided');
      }

      // Initialize with Bearer Token for read-only operations
      this.bearerClient = new TwitterApi(process.env.TWITTER_BEARER_TOKEN);

      // Initialize full client if all credentials are available
      if (process.env.TWITTER_API_KEY && 
          process.env.TWITTER_API_SECRET && 
          process.env.TWITTER_ACCESS_TOKEN && 
          process.env.TWITTER_ACCESS_SECRET) {
        
        this.client = new TwitterApi({
          appKey: process.env.TWITTER_API_KEY,
          appSecret: process.env.TWITTER_API_SECRET,
          accessToken: process.env.TWITTER_ACCESS_TOKEN,
          accessSecret: process.env.TWITTER_ACCESS_SECRET,
        });
      }

      // Test connection
      await this.testConnection();

      this.isInitialized = true;
      logger.info('Twitter service initialized successfully');
      return true;

    } catch (error) {
      logger.error('Failed to initialize Twitter service:', error);
      throw error;
    }
  }

  async testConnection() {
    try {
      const user = await this.bearerClient.v2.me();
      logger.info(`Connected to Twitter as: ${user.data?.username || 'Bot Account'}`);
    } catch (error) {
      // Try with bearer token only
      const rateLimits = await this.bearerClient.v1.get('application/rate_limit_status.json');
      logger.info('Twitter connection test successful (bearer token only)');
    }
  }

  async getUserByUsername(username) {
    try {
      if (!this.isInitialized) {
        throw new Error('Twitter service not initialized');
      }

      // Remove @ symbol if present
      const cleanUsername = username.replace('@', '');
      
      const user = await this.bearerClient.v2.userByUsername(cleanUsername, {
        'user.fields': ['id', 'name', 'username', 'description', 'public_metrics', 'verified']
      });

      return user.data;
    } catch (error) {
      logger.error(`Error getting user ${username}:`, error);
      throw error;
    }
  }

  async getUserTweets(userId, options = {}) {
    try {
      const {
        maxResults = 10,
        sinceId = null,
        excludeReplies = true,
        excludeRetweets = true
      } = options;

      const params = {
        max_results: maxResults,
        'tweet.fields': ['created_at', 'public_metrics', 'context_annotations', 'entities'],
        'user.fields': ['username', 'name'],
        exclude: []
      };

      if (excludeReplies) params.exclude.push('replies');
      if (excludeRetweets) params.exclude.push('retweets');
      if (sinceId) params.since_id = sinceId;

      const tweets = await this.bearerClient.v2.userTimeline(userId, params);
      return tweets;
    } catch (error) {
      logger.error(`Error getting tweets for user ${userId}:`, error);
      throw error;
    }
  }

  async searchTweets(query, options = {}) {
    try {
      const {
        maxResults = 10,
        sinceId = null
      } = options;

      const params = {
        query,
        max_results: maxResults,
        'tweet.fields': ['created_at', 'public_metrics', 'context_annotations', 'entities', 'author_id'],
        'user.fields': ['username', 'name'],
        expansions: ['author_id']
      };

      if (sinceId) params.since_id = sinceId;

      const tweets = await this.bearerClient.v2.search(query, params);
      return tweets;
    } catch (error) {
      logger.error(`Error searching tweets with query "${query}":`, error);
      throw error;
    }
  }

  extractTokenMentions(tweetText) {
    const tokenPatterns = [
      // $SYMBOL format (e.g., $ETH, $BTC)
      /\$([A-Z]{2,10})\b/gi,
      // Contract addresses (Ethereum format)
      /0x[a-fA-F0-9]{40}/g,
      // Common token mentions
      /\b(ethereum|bitcoin|bnb|polygon|avax|solana|cardano|chainlink|uniswap)\b/gi
    ];

    const tokens = [];
    
    for (const pattern of tokenPatterns) {
      const matches = tweetText.match(pattern);
      if (matches) {
        tokens.push(...matches);
      }
    }

    // Remove duplicates and process
    const uniqueTokens = [...new Set(tokens)].map(token => {
      if (token.startsWith('$')) {
        return {
          type: 'symbol',
          value: token.substring(1).toUpperCase(),
          confidence: 0.9
        };
      } else if (token.startsWith('0x')) {
        return {
          type: 'contract',
          value: token.toLowerCase(),
          confidence: 0.95
        };
      } else {
        return {
          type: 'mention',
          value: token.toLowerCase(),
          confidence: 0.7
        };
      }
    });

    return uniqueTokens;
  }

  analyzeSentiment(tweetText) {
    // Simple sentiment analysis
    const bullishWords = [
      'bullish', 'moon', 'pump', 'buy', 'accumulating', 'hodl', 'diamond hands',
      'to the moon', 'breakout', 'rally', 'surge', 'uptrend', 'long', 'calls'
    ];

    const bearishWords = [
      'bearish', 'dump', 'crash', 'sell', 'short', 'puts', 'decline',
      'downtrend', 'correction', 'dip', 'falling', 'drop', 'bear market'
    ];

    const text = tweetText.toLowerCase();
    
    let bullishScore = 0;
    let bearishScore = 0;

    for (const word of bullishWords) {
      if (text.includes(word)) bullishScore++;
    }

    for (const word of bearishWords) {
      if (text.includes(word)) bearishScore++;
    }

    if (bullishScore > bearishScore) return 'bullish';
    if (bearishScore > bullishScore) return 'bearish';
    return 'neutral';
  }

  formatTweetForNotification(tweet, user) {
    const tokens = this.extractTokenMentions(tweet.text);
    const sentiment = this.analyzeSentiment(tweet.text);
    
    let message = `🐦 *Tweet from @${user.username}*\n\n`;
    message += `"${tweet.text}"\n\n`;
    
    if (tokens.length > 0) {
      message += `💰 *Detected tokens:* ${tokens.map(t => t.value).join(', ')}\n`;
    }
    
    const sentimentEmoji = sentiment === 'bullish' ? '📈' : 
                          sentiment === 'bearish' ? '📉' : '😐';
    message += `${sentimentEmoji} *Sentiment:* ${sentiment}\n`;
    
    if (tweet.public_metrics) {
      message += `👍 ${tweet.public_metrics.like_count} | 🔄 ${tweet.public_metrics.retweet_count}`;
    }

    return message;
  }

  async getRateLimitStatus() {
    try {
      const rateLimits = await this.bearerClient.v1.get('application/rate_limit_status.json');
      return rateLimits;
    } catch (error) {
      logger.error('Error getting rate limit status:', error);
      return null;
    }
  }

  async waitForRateLimit(endpoint) {
    const status = this.rateLimitStatus.get(endpoint);
    if (!status) return;

    const now = Date.now();
    if (status.remaining <= 0 && now < status.resetTime) {
      const waitTime = status.resetTime - now + 1000; // Add 1s buffer
      logger.info(`Rate limited for ${endpoint}, waiting ${waitTime}ms`);
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }
  }

  updateRateLimitStatus(endpoint, headers) {
    if (headers['x-rate-limit-remaining'] && headers['x-rate-limit-reset']) {
      this.rateLimitStatus.set(endpoint, {
        remaining: parseInt(headers['x-rate-limit-remaining']),
        resetTime: parseInt(headers['x-rate-limit-reset']) * 1000
      });
    }
  }

  // Stream tweets from specific users
  async createUserStream(userIds, callback) {
    try {
      if (!this.client) {
        throw new Error('Full Twitter client not available for streaming');
      }

      const stream = await this.client.v2.searchStream({
        'tweet.fields': ['created_at', 'public_metrics', 'context_annotations', 'entities', 'author_id'],
        'user.fields': ['username', 'name'],
        expansions: ['author_id']
      });

      // Add rules to follow specific users
      const rules = userIds.map(userId => ({
        value: `from:${userId}`,
        tag: `user_${userId}`
      }));

      await this.client.v2.updateStreamRules({
        add: rules
      });

      stream.on('data', (tweet) => {
        callback(tweet);
      });

      stream.on('error', (error) => {
        logger.error('Twitter stream error:', error);
      });

      return stream;
    } catch (error) {
      logger.error('Error creating user stream:', error);
      throw error;
    }
  }

  // Get trending topics (if available)
  async getTrending(location = 1) { // 1 = worldwide
    try {
      const trends = await this.bearerClient.v1.get('trends/place.json', { id: location });
      return trends[0]?.trends || [];
    } catch (error) {
      logger.error('Error getting trending topics:', error);
      return [];
    }
  }

  // Validate Twitter username format
  isValidUsername(username) {
    const cleanUsername = username.replace('@', '');
    const usernameRegex = /^[A-Za-z0-9_]{1,15}$/;
    return usernameRegex.test(cleanUsername);
  }

  // Get user's follower count and verification status
  async getUserStats(username) {
    try {
      const user = await this.getUserByUsername(username);
      
      if (!user) return null;

      return {
        id: user.id,
        username: user.username,
        name: user.name,
        description: user.description,
        verified: user.verified || false,
        followers: user.public_metrics?.followers_count || 0,
        following: user.public_metrics?.following_count || 0,
        tweets: user.public_metrics?.tweet_count || 0
      };
    } catch (error) {
      logger.error(`Error getting user stats for ${username}:`, error);
      return null;
    }
  }
}

module.exports = new TwitterService();