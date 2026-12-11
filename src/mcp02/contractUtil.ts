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

    // Initialize MCP02 FT v3 artifacts
    this.transferCheckCodeHashArrayV3 = getTokenTransferCheckCodeHashArray(3).map(
      (v) => new Bytes(v)
    )
    this.unlockContractCodeHashArrayV3 = getTokenUnlockContractCheckCodeHashArray(3).map(
      (v) => new Bytes(v)
    )
    TokenGenesisFactory.lockingScriptSizeV3 = TokenGenesisFactory.calLockingScriptSize(3)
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
    let genesisContractV3 = TokenGenesisFactory.getDummyInstance(3)
    genesisContractV3.setDataPart('')
    this.tokenGenesisCodeHashV3 = genesisContractV3.getCodeHash()
    this.tokenCodeHashV3 = tokenContractV3.getCodeHash()
  }
}
