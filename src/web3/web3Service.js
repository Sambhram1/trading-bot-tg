const { ethers } = require('ethers');
const winston = require('winston');

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.simple(),
  transports: [new winston.transports.Console()]
});

class Web3Service {
  constructor() {
    this.providers = {};
    this.contracts = {};
    this.isInitialized = false;
  }

  async initialize() {
    try {
      // Initialize providers for different networks
      this.providers.ethereum = new ethers.JsonRpcProvider(
        process.env.ETH_RPC_URL || `https://mainnet.infura.io/v3/${process.env.INFURA_PROJECT_ID}`
      );
      
      this.providers.bsc = new ethers.JsonRpcProvider(
        process.env.BSC_RPC_URL || 'https://bsc-dataseed.binance.org/'
      );

      this.providers.polygon = new ethers.JsonRpcProvider(
        process.env.POLYGON_RPC_URL || `https://polygon-mainnet.infura.io/v3/${process.env.INFURA_PROJECT_ID}`
      );

      // Test connections
      await Promise.all([
        this.providers.ethereum.getNetwork(),
        this.providers.bsc.getNetwork(),
        this.providers.polygon.getNetwork()
      ]);

      // Initialize contracts (will be set after deployment)
      await this.initializeContracts();

      this.isInitialized = true;
      logger.info('Web3 service initialized successfully');
      return true;

    } catch (error) {
      logger.error('Failed to initialize Web3 service:', error);
      throw error;
    }
  }

  async initializeContracts() {
    try {
      // Contract ABIs will be loaded here
      // For now, we'll define basic ERC20 ABI for token interactions
      const ERC20_ABI = [
        'function name() view returns (string)',
        'function symbol() view returns (string)',
        'function decimals() view returns (uint8)',
        'function totalSupply() view returns (uint256)',
        'function balanceOf(address) view returns (uint256)',
        'function transfer(address to, uint256 amount) returns (bool)',
        'function allowance(address owner, address spender) view returns (uint256)',
        'function approve(address spender, uint256 amount) returns (bool)',
        'event Transfer(address indexed from, address indexed to, uint256 value)',
        'event Approval(address indexed owner, address indexed spender, uint256 value)'
      ];

      // Uniswap V2 Router ABI (simplified)
      const UNISWAP_V2_ROUTER_ABI = [
        'function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)',
        'function swapTokensForExactTokens(uint amountOut, uint amountInMax, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)',
        'function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)',
        'function getAmountsIn(uint amountOut, address[] calldata path) external view returns (uint[] memory amounts)'
      ];

      // Store ABIs for later use
      this.abis = {
        ERC20: ERC20_ABI,
        UniswapV2Router: UNISWAP_V2_ROUTER_ABI
      };

      // Initialize common contracts
      if (process.env.COPY_TRADING_FACTORY) {
        // Will be initialized after contract deployment
      }

      logger.info('Contracts initialized');
    } catch (error) {
      logger.error('Failed to initialize contracts:', error);
      throw error;
    }
  }

  getProvider(network = 'ethereum') {
    if (!this.isInitialized) {
      throw new Error('Web3Service not initialized');
    }
    return this.providers[network];
  }

  getSigner(privateKey, network = 'ethereum') {
    const provider = this.getProvider(network);
    return new ethers.Wallet(privateKey, provider);
  }

  isValidAddress(address) {
    try {
      return ethers.isAddress(address);
    } catch {
      return false;
    }
  }

  async getTokenInfo(tokenAddress, network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const tokenContract = new ethers.Contract(tokenAddress, this.abis.ERC20, provider);

      const [name, symbol, decimals] = await Promise.all([
        tokenContract.name(),
        tokenContract.symbol(),
        tokenContract.decimals()
      ]);

      return { name, symbol, decimals };
    } catch (error) {
      logger.error(`Failed to get token info for ${tokenAddress}:`, error);
      throw error;
    }
  }

  async getTokenBalance(tokenAddress, walletAddress, network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const tokenContract = new ethers.Contract(tokenAddress, this.abis.ERC20, provider);
      
      const balance = await tokenContract.balanceOf(walletAddress);
      const decimals = await tokenContract.decimals();
      
      return {
        raw: balance.toString(),
        formatted: ethers.formatUnits(balance, decimals)
      };
    } catch (error) {
      logger.error(`Failed to get token balance:`, error);
      throw error;
    }
  }

  async getETHBalance(walletAddress, network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const balance = await provider.getBalance(walletAddress);
      
      return {
        raw: balance.toString(),
        formatted: ethers.formatEther(balance)
      };
    } catch (error) {
      logger.error(`Failed to get ETH balance:`, error);
      throw error;
    }
  }

  async estimateGasPrice(network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const gasPrice = await provider.getFeeData();
      return gasPrice;
    } catch (error) {
      logger.error('Failed to estimate gas price:', error);
      throw error;
    }
  }

  async getTransactionReceipt(txHash, network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const receipt = await provider.getTransactionReceipt(txHash);
      return receipt;
    } catch (error) {
      logger.error(`Failed to get transaction receipt for ${txHash}:`, error);
      throw error;
    }
  }

  async waitForTransaction(txHash, network = 'ethereum', confirmations = 1) {
    try {
      const provider = this.getProvider(network);
      const receipt = await provider.waitForTransaction(txHash, confirmations);
      return receipt;
    } catch (error) {
      logger.error(`Failed to wait for transaction ${txHash}:`, error);
      throw error;
    }
  }

  // Monitor wallet for new transactions
  async monitorWallet(walletAddress, network = 'ethereum', callback) {
    try {
      const provider = this.getProvider(network);
      
      // Listen for incoming transactions
      provider.on({
        address: walletAddress
      }, (log) => {
        callback(log);
      });

      // Also monitor outgoing transactions by watching the latest block
      provider.on('block', async (blockNumber) => {
        try {
          const block = await provider.getBlock(blockNumber, true);
          
          if (block && block.transactions) {
            for (const tx of block.transactions) {
              if (tx.from && tx.from.toLowerCase() === walletAddress.toLowerCase()) {
                callback({
                  type: 'outgoing',
                  transaction: tx,
                  blockNumber
                });
              }
            }
          }
        } catch (error) {
          logger.error('Error monitoring block:', error);
        }
      });

      logger.info(`Started monitoring wallet ${walletAddress} on ${network}`);
      
    } catch (error) {
      logger.error(`Failed to monitor wallet ${walletAddress}:`, error);
      throw error;
    }
  }

  // Execute a token swap (copy trade)
  async executeSwap(params) {
    try {
      const {
        privateKey,
        tokenIn,
        tokenOut,
        amountIn,
        minAmountOut,
        network = 'ethereum',
        routerAddress,
        slippage = 3
      } = params;

      const signer = this.getSigner(privateKey, network);
      const router = new ethers.Contract(routerAddress, this.abis.UniswapV2Router, signer);

      // Calculate deadline (20 minutes from now)
      const deadline = Math.floor(Date.now() / 1000) + 60 * 20;

      // Create swap path
      const path = [tokenIn, tokenOut];

      // Execute swap
      const tx = await router.swapExactTokensForTokens(
        amountIn,
        minAmountOut,
        path,
        signer.address,
        deadline,
        {
          gasLimit: process.env.DEFAULT_GAS_LIMIT || 500000
        }
      );

      logger.info(`Swap transaction sent: ${tx.hash}`);
      
      // Wait for confirmation
      const receipt = await tx.wait();
      
      return {
        success: true,
        txHash: tx.hash,
        receipt,
        gasUsed: receipt.gasUsed.toString()
      };

    } catch (error) {
      logger.error('Failed to execute swap:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // Get swap quote
  async getSwapQuote(tokenIn, tokenOut, amountIn, routerAddress, network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const router = new ethers.Contract(routerAddress, this.abis.UniswapV2Router, provider);
      
      const path = [tokenIn, tokenOut];
      const amounts = await router.getAmountsOut(amountIn, path);
      
      return {
        amountIn: amounts[0].toString(),
        amountOut: amounts[1].toString(),
        path
      };
    } catch (error) {
      logger.error('Failed to get swap quote:', error);
      throw error;
    }
  }

  // Approve token spending
  async approveToken(tokenAddress, spenderAddress, amount, privateKey, network = 'ethereum') {
    try {
      const signer = this.getSigner(privateKey, network);
      const tokenContract = new ethers.Contract(tokenAddress, this.abis.ERC20, signer);
      
      const tx = await tokenContract.approve(spenderAddress, amount, {
        gasLimit: 100000
      });
      
      const receipt = await tx.wait();
      
      return {
        success: true,
        txHash: tx.hash,
        receipt
      };
    } catch (error) {
      logger.error('Failed to approve token:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  // Check token allowance
  async getTokenAllowance(tokenAddress, ownerAddress, spenderAddress, network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const tokenContract = new ethers.Contract(tokenAddress, this.abis.ERC20, provider);
      
      const allowance = await tokenContract.allowance(ownerAddress, spenderAddress);
      return allowance.toString();
    } catch (error) {
      logger.error('Failed to get token allowance:', error);
      throw error;
    }
  }

  // Parse transaction logs to extract trade information
  parseTradeFromTransaction(receipt) {
    try {
      // Parse logs to extract trade details
      const trades = [];
      
      for (const log of receipt.logs) {
        try {
          // Try to decode as ERC20 Transfer event
          const transferInterface = new ethers.Interface(this.abis.ERC20);
          const decoded = transferInterface.parseLog(log);
          
          if (decoded && decoded.name === 'Transfer') {
            trades.push({
              type: 'transfer',
              token: log.address,
              from: decoded.args.from,
              to: decoded.args.to,
              amount: decoded.args.value.toString()
            });
          }
        } catch {
          // Log might not be a Transfer event, continue
        }
      }
      
      return trades;
    } catch (error) {
      logger.error('Failed to parse trade from transaction:', error);
      return [];
    }
  }

  // Get current gas fees
  async getGasFees(network = 'ethereum') {
    try {
      const provider = this.getProvider(network);
      const feeData = await provider.getFeeData();
      
      return {
        gasPrice: feeData.gasPrice ? feeData.gasPrice.toString() : null,
        maxFeePerGas: feeData.maxFeePerGas ? feeData.maxFeePerGas.toString() : null,
        maxPriorityFeePerGas: feeData.maxPriorityFeePerGas ? feeData.maxPriorityFeePerGas.toString() : null
      };
    } catch (error) {
      logger.error('Failed to get gas fees:', error);
      throw error;
    }
  }

  // Calculate optimal gas settings
  calculateGasSettings(baseFee, priorityFee, speed = 'standard') {
    const multipliers = {
      slow: 1.1,
      standard: 1.2,
      fast: 1.5
    };
    
    const multiplier = multipliers[speed] || multipliers.standard;
    
    return {
      maxFeePerGas: Math.floor(baseFee * multiplier + priorityFee),
      maxPriorityFeePerGas: priorityFee
    };
  }
}

module.exports = new Web3Service();