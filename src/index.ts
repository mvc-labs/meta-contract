import {
  NftManager,
  ContractUtil as NftContractUtil,
  FROZEN_NFT_V3_CODEHASHES,
  determineNftCodehashVersion,
  getValidNftCodeHashArray,
} from './mcp01'
import {
  NftMarketV2Sdk,
  NftSellSpaceV2Proto,
  NftSellFtV2Proto,
  TokenBuyNftV2Proto,
  MarketV2Common,
  MarketV2Artifacts,
} from './mcp01/market-v2'
import {
  FtManager,
  ContractUtil as FtContractUtil,
  determineCodehashVersion,
  getValidFtCodeHashArray,
} from './mcp02'
import { FROZEN_FT_V3_CODEHASHES } from './mcp02/contractUtil'

import * as mvc from './mvc'
export const BN = mvc.crypto.BN
export { mvc }

export { Net } from './net'
export { API_NET, API_TARGET, Api } from './api'
export { OutputType, TxDecoder } from './tx-decoder'
export { TxComposer } from './tx-composer'
export { Wallet } from './wallet'

// 兼容
const SensibleNFT = NftManager
const SensibleFT = FtManager
export {
  SensibleNFT,
  SensibleFT,
  NftManager,
  FtManager,
  NftContractUtil,
  FtContractUtil,
  FROZEN_NFT_V3_CODEHASHES,
  FROZEN_FT_V3_CODEHASHES,
  determineNftCodehashVersion,
  determineCodehashVersion,
  getValidNftCodeHashArray,
  getValidFtCodeHashArray,
  NftMarketV2Sdk,
  NftSellSpaceV2Proto,
  NftSellFtV2Proto,
  TokenBuyNftV2Proto,
  MarketV2Common,
  MarketV2Artifacts,
}
