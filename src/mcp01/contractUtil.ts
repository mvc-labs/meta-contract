import { buildContractClass, Bytes } from '../scryptlib'
import * as mvc from '../mvc'
import { NftFactory } from './contract-factory/nft'
import { NftGenesisFactory } from './contract-factory/nftGenesis'
import { NftSellFactory } from './contract-factory/nftSell'
import {
  NftUnlockContractCheckFactory,
  NFT_UNLOCK_CONTRACT_TYPE,
} from './contract-factory/nftUnlockContractCheck'

function getNftUnlockContractCheckCodeHashArray(version: number = 2): string[] {
  let contractArray = [
    NftUnlockContractCheckFactory.createContract(NFT_UNLOCK_CONTRACT_TYPE.OUT_3, version),
    NftUnlockContractCheckFactory.createContract(NFT_UNLOCK_CONTRACT_TYPE.OUT_6, version),
    NftUnlockContractCheckFactory.createContract(NFT_UNLOCK_CONTRACT_TYPE.OUT_10, version),
    NftUnlockContractCheckFactory.createContract(NFT_UNLOCK_CONTRACT_TYPE.OUT_20, version),
    NftUnlockContractCheckFactory.createContract(NFT_UNLOCK_CONTRACT_TYPE.OUT_100, version),
  ]
  return contractArray.map((v) => v.getCodeHash())
}

function getZeroArgContractCodeHash(desc: any): string {
  const Cls = buildContractClass(desc)
  const inst = new Cls()
  return mvc.crypto.Hash.sha256ripemd160(inst.codePart.toBuffer()).toString('hex')
}

type ContractConfig = {
  unlockContractCodeHashArray: string[]
  tokenGenesisSize: number
  tokenSize: number
  nftSellSize: number
  unlockContractSizes: number[]
}

export const FROZEN_NFT_V3_CODEHASHES = {
  tokenCodeHash: '6d21e1b3cfe22730b567489c003e96e22a23388b',
  tokenGenesisCodeHash: 'de32804f155213ef40a9fe82fedda43635b105a0',
  unlockContractCodeHashArray: [
    '21458f53e29e356705a7764862ac0d9fa3785afb',
    'fab3cea9d7e8c4c5e41c2c34bb231b15cff3953a',
    '31a8efd22e27668b8d4a3a37e82413df270b9aa5',
    '3802ff86914f75d03d8ab6377ce4434f78c83d7e',
    'ae5f81064365d166a4c273006d42a8a35861118d',
  ],
  nftSellForSpaceV2CodeHash: '3208a2f51e2fd3e80146707689c8aeafd3889d70',
  nftSellForTokenV2CodeHash: '41c2c9c11033c50ddf800d6e1ba68d6fa180f7dc',
  tokenBuyForNftV2CodeHash: '55617d3e45699b9d5c986e5ef870133fb9f06c6a',
} as const

export class ContractUtil {
  static unlockContractCodeHashArray: Bytes[]
  static tokenCodeHash: string
  static tokenGenesisCodeHash: string

  static unlockContractCodeHashArrayV3: Bytes[]
  static tokenCodeHashV3: string
  static tokenGenesisCodeHashV3: string

  static nftSellForSpaceV2CodeHash: string
  static nftSellForTokenV2CodeHash: string
  static tokenBuyForNftV2CodeHash: string

  public static getUnlockContractCodeHashArray(version: number = 2): Bytes[] {
    return version === 3 ? this.unlockContractCodeHashArrayV3 : this.unlockContractCodeHashArray
  }

  public static init(config?: ContractConfig) {
    if (config) {
      this.unlockContractCodeHashArray = config.unlockContractCodeHashArray.map((v) => new Bytes(v))
      NftGenesisFactory.lockingScriptSize = config.tokenGenesisSize
      NftFactory.lockingScriptSize = config.tokenSize
      NftSellFactory.lockingScriptSize = config.nftSellSize
      NftUnlockContractCheckFactory.unlockContractTypeInfos.forEach((v, idx) => {
        v.lockingScriptSize = config.unlockContractSizes[idx]
      })
    } else {
      this.unlockContractCodeHashArray = getNftUnlockContractCheckCodeHashArray(2).map(
        (v) => new Bytes(v)
      )
      NftGenesisFactory.lockingScriptSize = NftGenesisFactory.calLockingScriptSize(2)
      NftFactory.lockingScriptSize = NftFactory.calLockingScriptSize(2)
      NftSellFactory.lockingScriptSize = NftSellFactory.calLockingScriptSize()
      NftUnlockContractCheckFactory.unlockContractTypeInfos.forEach((v) => {
        v.lockingScriptSize = NftUnlockContractCheckFactory.calLockingScriptSize(v.type, 2)
      })
    }

    let tokenContract = NftFactory.getDummyInstance(2)
    tokenContract.setDataPart('')
    let genesisContract = NftGenesisFactory.getDummyInstance(2)
    genesisContract.setDataPart('')
    this.tokenCodeHash = tokenContract.getCodeHash()
    this.tokenGenesisCodeHash = genesisContract.getCodeHash()

    // Initialize MCP01 NFT v3 artifacts (NftGenesisV3 is zero-arg and MUST be computed before NftV3)
    this.unlockContractCodeHashArrayV3 = getNftUnlockContractCheckCodeHashArray(3).map(
      (v) => new Bytes(v)
    )
    NftUnlockContractCheckFactory.unlockContractTypeInfos.forEach((v) => {
      v.lockingScriptSizeV3 = NftUnlockContractCheckFactory.calLockingScriptSize(v.type, 3)
    })

    NftGenesisFactory.lockingScriptSizeV3 = NftGenesisFactory.calLockingScriptSize(3)
    let genesisContractV3 = NftGenesisFactory.getDummyInstance(3)
    genesisContractV3.setDataPart('')
    this.tokenGenesisCodeHashV3 = genesisContractV3.getCodeHash()

    NftFactory.nftGenesisCodeHashV3 = this.tokenGenesisCodeHashV3
    NftFactory.lockingScriptSizeV3 = NftFactory.calLockingScriptSize(3)
    let tokenContractV3 = NftFactory.getDummyInstance(3)
    tokenContractV3.setDataPart('')
    this.tokenCodeHashV3 = tokenContractV3.getCodeHash()

    // Initialize frozen SIGHASH_ALL Market V2 codeHashes
    this.nftSellForSpaceV2CodeHash = getZeroArgContractCodeHash(
      require('./contract-desc/nftSellForSpaceV2_desc.json')
    )
    this.nftSellForTokenV2CodeHash = getZeroArgContractCodeHash(
      require('./contract-desc/nftSellForTokenV2_desc.json')
    )
    this.tokenBuyForNftV2CodeHash = getZeroArgContractCodeHash(
      require('./contract-desc/tokenBuyForNftV2_desc.json')
    )

    // Startup fail-closed assertion against all 10/10 frozen NFT v3 + Market V2 codeHashes
    if (this.tokenCodeHashV3 !== FROZEN_NFT_V3_CODEHASHES.tokenCodeHash) {
      throw new Error(
        `NFT v3 tokenCodeHash mismatch: got ${this.tokenCodeHashV3}, expected ${FROZEN_NFT_V3_CODEHASHES.tokenCodeHash}`
      )
    }
    if (this.tokenGenesisCodeHashV3 !== FROZEN_NFT_V3_CODEHASHES.tokenGenesisCodeHash) {
      throw new Error(
        `NFT v3 tokenGenesisCodeHash mismatch: got ${this.tokenGenesisCodeHashV3}, expected ${FROZEN_NFT_V3_CODEHASHES.tokenGenesisCodeHash}`
      )
    }
    const gotUnlock = this.unlockContractCodeHashArrayV3.map((b) => b.value)
    if (
      gotUnlock.length !== FROZEN_NFT_V3_CODEHASHES.unlockContractCodeHashArray.length ||
      gotUnlock.some((h, i) => h !== FROZEN_NFT_V3_CODEHASHES.unlockContractCodeHashArray[i])
    ) {
      throw new Error(`NFT v3 unlockContractCodeHashArray mismatch: ${JSON.stringify(gotUnlock)}`)
    }
    if (this.nftSellForSpaceV2CodeHash !== FROZEN_NFT_V3_CODEHASHES.nftSellForSpaceV2CodeHash) {
      throw new Error(
        `Market V2 NftSellForSpaceV2 codeHash mismatch: got ${this.nftSellForSpaceV2CodeHash}, expected ${FROZEN_NFT_V3_CODEHASHES.nftSellForSpaceV2CodeHash}`
      )
    }
    if (this.nftSellForTokenV2CodeHash !== FROZEN_NFT_V3_CODEHASHES.nftSellForTokenV2CodeHash) {
      throw new Error(
        `Market V2 NftSellForTokenV2 codeHash mismatch: got ${this.nftSellForTokenV2CodeHash}, expected ${FROZEN_NFT_V3_CODEHASHES.nftSellForTokenV2CodeHash}`
      )
    }
    if (this.tokenBuyForNftV2CodeHash !== FROZEN_NFT_V3_CODEHASHES.tokenBuyForNftV2CodeHash) {
      throw new Error(
        `Market V2 TokenBuyForNftV2 codeHash mismatch: got ${this.tokenBuyForNftV2CodeHash}, expected ${FROZEN_NFT_V3_CODEHASHES.tokenBuyForNftV2CodeHash}`
      )
    }
  }
}
