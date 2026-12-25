/**
 * When we browserify the source, buffer in elliptic/node_modules/bn.js is null.
 * Add the code to fix that.
 */
if (typeof globalThis.window !== 'undefined') {
  var window: any = globalThis.window
  if (typeof window.Buffer == 'undefined') {
    const Buffer = require('buffer/index').Buffer
    window.Buffer = Buffer
  }
}

import * as mvc from './mvc'
export { mvc }

const BN = mvc.crypto.BN
export { BN }

export { Net } from './net'
export { API_NET, API_TARGET, Api } from './api'
export { OutputType, TxDecoder } from './tx-decoder'
export { TxComposer } from './tx-composer'
export { Wallet } from './wallet'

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
