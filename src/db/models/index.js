const mongoose = require('mongoose');

// User Schema
const userSchema = new mongoose.Schema({
  telegramId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  username: String,
  firstName: String,
  lastName: String,
  walletAddress: {
    type: String,
    index: true
  },
  privateKey: {
    type: String, // Encrypted
    select: false
  },
  isWalletConnected: {
    type: Boolean,
    default: false
  },
  subscriptionTier: {
    type: String,
    enum: ['free', 'premium'],
    default: 'free'
  },
  subscriptionExpiry: Date,
  copyTradingSettings: {
    enabled: {
      type: Boolean,
      default: false
    },
    maxInvestmentPerTrade: {
      type: Number,
      default: 0.1 // ETH
    },
    portfolioPercentage: {
      type: Number,
      default: 5 // 5%
    },
    stopLoss: {
      type: Number,
      default: 10 // 10%
    },
    takeProfit: {
      type: Number,
      default: 50 // 50%
    },
    slippageTolerance: {
      type: Number,
      default: 3 // 3%
    }
  },
  followedTraders: [{
    traderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Trader'
    },
    followSince: {
      type: Date,
      default: Date.now
    },
    notifications: {
      trades: {
        type: Boolean,
        default: true
      },
      tweets: {
        type: Boolean,
        default: false
      }
    }
  }],
  alertSettings: {
    trades: {
      type: Boolean,
      default: true
    },
    tweets: {
      type: Boolean,
      default: false
    },
    dailySummary: {
      type: Boolean,
      default: false
    }
  },
  statistics: {
    totalTrades: {
      type: Number,
      default: 0
    },
    profitLoss: {
      type: Number,
      default: 0
    },
    winRate: {
      type: Number,
      default: 0
    }
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  lastActive: {
    type: Date,
    default: Date.now
  }
});

// Trader Schema
const traderSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },
  walletAddress: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  twitterHandle: {
    type: String,
    index: true
  },
  twitterUserId: String,
  description: String,
  isVerified: {
    type: Boolean,
    default: false
  },
  isActive: {
    type: Boolean,
    default: true
  },
  statistics: {
    totalTrades: {
      type: Number,
      default: 0
    },
    winRate: {
      type: Number,
      default: 0
    },
    totalROI: {
      type: Number,
      default: 0
    },
    followers: {
      type: Number,
      default: 0
    },
    avgTradeSize: {
      type: Number,
      default: 0
    }
  },
  performanceFee: {
    type: Number,
    default: 2.5 // 2.5%
  },
  createdAt: {
    type: Date,
    default: Date.now
  },
  lastTradeAt: Date
});

// Trade Schema
const tradeSchema = new mongoose.Schema({
  traderAddress: {
    type: String,
    required: true,
    index: true
  },
  traderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trader'
  },
  txHash: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  blockNumber: {
    type: Number,
    required: true
  },
  type: {
    type: String,
    enum: ['buy', 'sell'],
    required: true
  },
  tokenAddress: {
    type: String,
    required: true
  },
  tokenSymbol: String,
  tokenName: String,
  amount: {
    type: String, // Use string for large numbers
    required: true
  },
  priceUSD: Number,
  valueUSD: Number,
  gasUsed: Number,
  gasPrice: String,
  dexRouter: String,
  timestamp: {
    type: Date,
    required: true
  },
  copied: [{
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    txHash: String,
    amount: String,
    status: {
      type: String,
      enum: ['pending', 'success', 'failed'],
      default: 'pending'
    },
    copiedAt: {
      type: Date,
      default: Date.now
    }
  }],
  metadata: mongoose.Schema.Types.Mixed
});

// Copy Trade Schema
const copyTradeSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  originalTradeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trade',
    required: true
  },
  traderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trader',
    required: true
  },
  txHash: String,
  status: {
    type: String,
    enum: ['pending', 'success', 'failed'],
    default: 'pending'
  },
  type: {
    type: String,
    enum: ['buy', 'sell'],
    required: true
  },
  tokenAddress: {
    type: String,
    required: true
  },
  amount: String,
  priceUSD: Number,
  valueUSD: Number,
  performanceFee: Number,
  gasUsed: Number,
  errorMessage: String,
  createdAt: {
    type: Date,
    default: Date.now
  },
  executedAt: Date
});

// Tweet Schema
const tweetSchema = new mongoose.Schema({
  tweetId: {
    type: String,
    required: true,
    unique: true
  },
  traderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trader'
  },
  twitterUserId: String,
  text: {
    type: String,
    required: true
  },
  detectedTokens: [{
    symbol: String,
    contractAddress: String,
    confidence: Number
  }],
  engagement: {
    likes: Number,
    retweets: Number,
    replies: Number
  },
  sentiment: {
    type: String,
    enum: ['bullish', 'bearish', 'neutral'],
    default: 'neutral'
  },
  createdAt: {
    type: Date,
    required: true
  },
  notifiedUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }]
});

// Subscription Schema
const subscriptionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  tier: {
    type: String,
    enum: ['premium'],
    required: true
  },
  txHash: String,
  amount: Number,
  currency: {
    type: String,
    default: 'USDT'
  },
  startDate: {
    type: Date,
    default: Date.now
  },
  endDate: {
    type: Date,
    required: true
  },
  isActive: {
    type: Boolean,
    default: true
  },
  autoRenew: {
    type: Boolean,
    default: false
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Analytics Schema
const analyticsSchema = new mongoose.Schema({
  date: {
    type: Date,
    required: true,
    index: true
  },
  metrics: {
    activeUsers: Number,
    totalTrades: Number,
    totalVolume: Number,
    newSignups: Number,
    premiumSubscriptions: Number,
    revenue: Number
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

// Create models
const User = mongoose.model('User', userSchema);
const Trader = mongoose.model('Trader', traderSchema);
const Trade = mongoose.model('Trade', tradeSchema);
const CopyTrade = mongoose.model('CopyTrade', copyTradeSchema);
const Tweet = mongoose.model('Tweet', tweetSchema);
const Subscription = mongoose.model('Subscription', subscriptionSchema);
const Analytics = mongoose.model('Analytics', analyticsSchema);

module.exports = {
  User,
  Trader,
  Trade,
  CopyTrade,
  Tweet,
  Subscription,
  Analytics
};