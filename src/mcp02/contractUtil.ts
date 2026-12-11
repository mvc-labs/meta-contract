import { Bytes } from 'mvc-scrypt'
import { TokenFactory } from './contract-factory/token'
import { TokenGenesisFactory } from './contract-factory/tokenGenesis'
import {
  TokenTransferCheckFactory,
  TOKEN_TRANSFER_TYPE,
} from './contract-factory/tokenTransferCheck'
import {
  TokenUnlockContractCheckFactory,
  TOKEN_UNLOCK_TYPE,
} from './contract-factory/tokenUnlockContractCheck'

function getTokenTransferCheckCodeHashArray(version: number = 2): string[] {
  let contractArray = [
    TokenTransferCheckFactory.createContract(TOKEN_TRANSFER_TYPE.IN_3_OUT_3, version),
    TokenTransferCheckFactory.createContract(TOKEN_TRANSFER_TYPE.IN_6_OUT_6, version),
    TokenTransferCheckFactory.createContract(TOKEN_TRANSFER_TYPE.IN_10_OUT_10, version),
    TokenTransferCheckFactory.createContract(TOKEN_TRANSFER_TYPE.IN_20_OUT_3, version),
    TokenTransferCheckFactory.createContract(TOKEN_TRANSFER_TYPE.IN_3_OUT_100, version),
  ]
  return contractArray.map((v) => v.getCodeHash())
}

function getTokenUnlockContractCheckCodeHashArray(version: number = 2): string[] {
  let contractArray = [
    TokenUnlockContractCheckFactory.createContract(TOKEN_UNLOCK_TYPE.IN_2_OUT_5, version),
    TokenUnlockContractCheckFactory.createContract(TOKEN_UNLOCK_TYPE.IN_4_OUT_8, version),
    TokenUnlockContractCheckFactory.createContract(TOKEN_UNLOCK_TYPE.IN_8_OUT_12, version),
    TokenUnlockContractCheckFactory.createContract(TOKEN_UNLOCK_TYPE.IN_20_OUT_5, version),
    TokenUnlockContractCheckFactory.createContract(TOKEN_UNLOCK_TYPE.IN_3_OUT_100, version),
  ]
  return contractArray.map((v) => v.getCodeHash())
}

type ContractConfig = {
  transferCheckCodeHashArray: string[]
  unlockContractCodeHashArray: string[]
  tokenGenesisSize: number
  tokenSize: number
  tokenTransferCheckSizes: number[]
}

export const FROZEN_FT_V3_CODEHASHES = {
  tokenCodeHash: 'f3bf58064d4a814149df16fea71d3f69c30460ee',
  tokenGenesisCodeHash: '838a83f775adfed0a133229d91e76d843db8fee0',
  transferCheckCodeHashArray: [
    'ffb6add42a61d3547a3865e81c292e8d8eb52411',
    'e1ff035979d47f61d56968e54db9e5fb440d2069',
    'b383039f733b1e2e5fd20289cd9517d64cba43b0',
    'dfb65bec12540ad02a1b808987fbc9c7dd2acade',
    '56522c06f3ab7654a4a7fbf60b0045f32cdd1c2a',
  ],
  unlockContractCodeHashArray: [
    'ee6ff71d4769682d8f75e993e0bccb67aae30097',
    '88ba55653c7ae124d0e97d9d0bace80113aa4eed',
    'acec77afd75c44915082d8c43a04ec6389727187',
    'c8c90279cea508d6279ba81f70567dd78a17293d',
    '579bf91c1a328baf96b4236dcea656bdefa9d18a',
  ],
} as const

export class ContractUtil {
  static transferCheckCodeHashArray: Bytes[]
  static unlockContractCodeHashArray: Bytes[]
  static tokenCodeHash: string
  static tokenGenesisCodeHash: string

  static transferCheckCodeHashArrayV3: Bytes[]
  static unlockContractCodeHashArrayV3: Bytes[]
  static tokenCodeHashV3: string
  static tokenGenesisCodeHashV3: string

  public static getTransferCheckCodeHashArray(version: number = 2): Bytes[] {
    return version === 3 ? this.transferCheckCodeHashArrayV3 : this.transferCheckCodeHashArray
  }

  public static getUnlockContractCodeHashArray(version: number = 2): Bytes[] {
    return version === 3 ? this.unlockContractCodeHashArrayV3 : this.unlockContractCodeHashArray
  }

  public static init(config?: ContractConfig) {
    if (config) {
      this.transferCheckCodeHashArray = config.transferCheckCodeHashArray.map((v) => new Bytes(v))
      this.unlockContractCodeHashArray = config.unlockContractCodeHashArray.map((v) => new Bytes(v))
      TokenGenesisFactory.lockingScriptSize = config.tokenGenesisSize
      TokenFactory.lockingScriptSize = config.tokenSize
      TokenTransferCheckFactory.tokenTransferTypeInfos.forEach((v, idx) => {
        v.lockingScriptSize = config.tokenTransferCheckSizes[idx]
      })
    } else {
      this.transferCheckCodeHashArray = getTokenTransferCheckCodeHashArray(2).map(
        (v) => new Bytes(v)
      )
      this.unlockContractCodeHashArray = getTokenUnlockContractCheckCodeHashArray(2).map(
        (v) => new Bytes(v)
      )
      TokenGenesisFactory.lockingScriptSize = TokenGenesisFactory.calLockingScriptSize(2)
      TokenFactory.lockingScriptSize = TokenFactory.calLockingScriptSize(2)
      TokenTransferCheckFactory.tokenTransferTypeInfos.forEach((v) => {
        v.lockingScriptSize = TokenTransferCheckFactory.calLockingScriptSize(v.type, 2)
      })
    }

    TokenUnlockContractCheckFactory.tokenUnlockTypeInfos.forEach((v) => {
      v.lockingScriptSize = TokenUnlockContractCheckFactory.calLockingScriptSize(v.type, 2)
    })

    // Initialize MCP02 FT v3 artifacts (TokenV3 MUST be initialized before TokenGenesisV3 so tokenCodeHashV3 is bound)
    this.transferCheckCodeHashArrayV3 = getTokenTransferCheckCodeHashArray(3).map(
      (v) => new Bytes(v)
    )
    this.unlockContractCodeHashArrayV3 = getTokenUnlockContractCheckCodeHashArray(3).map(
      (v) => new Bytes(v)
    )
    TokenFactory.lockingScriptSizeV3 = TokenFactory.calLockingScriptSize(3)
    TokenTransferCheckFactory.tokenTransferTypeInfos.forEach((v) => {
      v.lockingScriptSizeV3 = TokenTransferCheckFactory.calLockingScriptSize(v.type, 3)
    })
    TokenUnlockContractCheckFactory.tokenUnlockTypeInfos.forEach((v) => {
      v.lockingScriptSizeV3 = TokenUnlockContractCheckFactory.calLockingScriptSize(v.type, 3)
    })

    let tokenContract = TokenFactory.getDummyInstance(2)
    tokenContract.setDataPart('')
    let genesisContract = TokenGenesisFactory.getDummyInstance(2)
    genesisContract.setDataPart('')
    this.tokenGenesisCodeHash = genesisContract.getCodeHash()
    this.tokenCodeHash = tokenContract.getCodeHash()

    let tokenContractV3 = TokenFactory.getDummyInstance(3)
    tokenContractV3.setDataPart('')
    this.tokenCodeHashV3 = tokenContractV3.getCodeHash()
    TokenGenesisFactory.tokenCodeHashV3 = this.tokenCodeHashV3
    TokenGenesisFactory.lockingScriptSizeV3 = TokenGenesisFactory.calLockingScriptSize(3)
    let genesisContractV3 = TokenGenesisFactory.getDummyInstance(3)
    genesisContractV3.setDataPart('')
    this.tokenGenesisCodeHashV3 = genesisContractV3.getCodeHash()

    // Startup fail-closed assertion against frozen FT v3 codeHashes (Agent-A A-1)
    if (this.tokenCodeHashV3 !== FROZEN_FT_V3_CODEHASHES.tokenCodeHash) {
      throw new Error(
        `FT v3 tokenCodeHash mismatch: got ${this.tokenCodeHashV3}, expected ${FROZEN_FT_V3_CODEHASHES.tokenCodeHash}`
      )
    }
    if (this.tokenGenesisCodeHashV3 !== FROZEN_FT_V3_CODEHASHES.tokenGenesisCodeHash) {
      throw new Error(
        `FT v3 tokenGenesisCodeHash mismatch: got ${this.tokenGenesisCodeHashV3}, expected ${FROZEN_FT_V3_CODEHASHES.tokenGenesisCodeHash}`
      )
    }
    const gotTransfer = this.transferCheckCodeHashArrayV3.map((b) => b.value)
    if (
      gotTransfer.length !== FROZEN_FT_V3_CODEHASHES.transferCheckCodeHashArray.length ||
      gotTransfer.some((h, i) => h !== FROZEN_FT_V3_CODEHASHES.transferCheckCodeHashArray[i])
    ) {
      throw new Error(`FT v3 transferCheckCodeHashArray mismatch: ${JSON.stringify(gotTransfer)}`)
    }
    const gotUnlock = this.unlockContractCodeHashArrayV3.map((b) => b.value)
    if (
      gotUnlock.length !== FROZEN_FT_V3_CODEHASHES.unlockContractCodeHashArray.length ||
      gotUnlock.some((h, i) => h !== FROZEN_FT_V3_CODEHASHES.unlockContractCodeHashArray[i])
    ) {
      throw new Error(`FT v3 unlockContractCodeHashArray mismatch: ${JSON.stringify(gotUnlock)}`)
    }
  }
}
