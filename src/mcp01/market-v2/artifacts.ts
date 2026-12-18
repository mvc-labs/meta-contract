import { FROZEN_NFT_V3_CODEHASHES } from '../contractUtil'
import { FROZEN_FT_V3_CODEHASHES } from '../../mcp02/contractUtil'

export const NFT_V3_CODE_HASH: string = FROZEN_NFT_V3_CODEHASHES.tokenCodeHash
export const NFT_GENESIS_V3_CODE_HASH: string = FROZEN_NFT_V3_CODEHASHES.tokenGenesisCodeHash
export const NFT_V3_MAX_BATCH = 10
export const NFT_V3_UNLOCK_CHECK_CODE_HASHES: string[] = [
  ...FROZEN_NFT_V3_CODEHASHES.unlockContractCodeHashArray,
]
export const NFT_V3_UNLOCK_CHECK_MAX_OUTPUTS: number[] = [3, 6, 10, 20, 100]

export const FT_V3_CODE_HASH: string = FROZEN_FT_V3_CODEHASHES.tokenCodeHash
export const FT_V3_UNLOCK_CHECK_2TO5_CODE_HASH: string =
  FROZEN_FT_V3_CODEHASHES.unlockContractCodeHashArray[0]
export const FT_V3_UNLOCK_CHECK_4TO8_CODE_HASH: string =
  FROZEN_FT_V3_CODEHASHES.unlockContractCodeHashArray[1]
export const FT_V3_UNLOCK_CHECK_8TO12_CODE_HASH: string =
  FROZEN_FT_V3_CODEHASHES.unlockContractCodeHashArray[2]

export const NFT_SELL_SPACE_V2_CODE_HASH: string =
  FROZEN_NFT_V3_CODEHASHES.nftSellForSpaceV2CodeHash
export const NFT_SELL_FT_V2_CODE_HASH: string =
  FROZEN_NFT_V3_CODEHASHES.nftSellForTokenV2CodeHash
export const TOKEN_BUY_NFT_V2_CODE_HASH: string =
  FROZEN_NFT_V3_CODEHASHES.tokenBuyForNftV2CodeHash

export const NFT_V3_DESC: Record<string, any> = require('../contract-desc/nft-v3_desc.json')
export const NFT_GENESIS_V3_DESC: Record<string, any> = require('../contract-desc/nftGenesis-v3_desc.json')
export const NFT_UNLOCK_CHECK_V3_3_DESC: Record<string, any> = require('../contract-desc/nftUnlockContractCheck-v3_desc.json')
export const NFT_UNLOCK_CHECK_V3_6_DESC: Record<string, any> = require('../contract-desc/nftUnlockContractCheck-v3_6_desc.json')
export const NFT_UNLOCK_CHECK_V3_10_DESC: Record<string, any> = require('../contract-desc/nftUnlockContractCheck-v3_10_desc.json')
export const NFT_UNLOCK_CHECK_V3_20_DESC: Record<string, any> = require('../contract-desc/nftUnlockContractCheck-v3_20_desc.json')
export const NFT_UNLOCK_CHECK_V3_100_DESC: Record<string, any> = require('../contract-desc/nftUnlockContractCheck-v3_100_desc.json')
export const TX_UTIL_DESC: Record<string, any> = require('../contract-desc/txUtil_desc.json')
export const NFT_SELL_FOR_SPACE_V2_DESC: Record<string, any> = require('../contract-desc/nftSellForSpaceV2_desc.json')
export const NFT_SELL_FOR_TOKEN_V2_DESC: Record<string, any> = require('../contract-desc/nftSellForTokenV2_desc.json')
export const TOKEN_BUY_FOR_NFT_V2_DESC: Record<string, any> = require('../contract-desc/tokenBuyForNftV2_desc.json')
