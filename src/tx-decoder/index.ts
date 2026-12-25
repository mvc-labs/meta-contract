// import { SensibleNFT } from '../bcp01'
// import { SensibleFT } from '../bcp02'
import * as mvc from '../mvc'
import * as proto from '../common/protoheader'
import { API_NET } from '../api'
import { NftManager, FtManager } from '..'
export enum OutputType {
  SENSIBLE_NFT,
  SENSIBLE_FT,
  P2PKH,
  OP_RETURN,
  UNKNOWN,
}

type DecodedOutput = {
  type: OutputType
  satoshis: number
  data?: any
  address?: string
}

export class TxDecoder {
  static decodeOutput(output: mvc.Transaction.Output, network: API_NET): DecodedOutput {
    let scriptBuf = output.script.toBuffer()
    if (proto.hasProtoFlag(scriptBuf)) {
      let protoType = proto.getProtoType(scriptBuf)
      // parseTokenScript returns null unless the output belongs to a known contract: the proto
      // flag alone can be appended to arbitrary data, so it no longer makes an output a token
      let data = null
      if (protoType == proto.PROTO_TYPE.NFT) {
        data = NftManager.parseTokenScript(scriptBuf, network)
      } else if (protoType == proto.PROTO_TYPE.FT) {
        data = FtManager.parseTokenScript(scriptBuf, network)
      }
      if (data) {
        return {
          type:
            protoType == proto.PROTO_TYPE.NFT ? OutputType.SENSIBLE_NFT : OutputType.SENSIBLE_FT,
          satoshis: output.satoshis,
          data,
        }
      }
    }
    if (output.script.isPublicKeyHashOut()) {
      return {
        type: OutputType.P2PKH,
        satoshis: output.satoshis,
        address: output.script.toAddress(network).toString(),
      }
    } else if (output.script.isSafeDataOut()) {
      return {
        type: OutputType.OP_RETURN,
        satoshis: 0,
      }
    } else {
      return {
        type: OutputType.UNKNOWN,
        satoshis: output.satoshis,
      }
    }
  }

  static decodeTx(tx: mvc.Transaction, network: API_NET = API_NET.MAIN) {
    let inputs: DecodedOutput[] = []
    tx.inputs.forEach((v) => {
      if (v.output) {
        inputs.push(this.decodeOutput(v.output, network))
      }
    })

    let outputs: DecodedOutput[] = []
    tx.outputs.forEach((v) => {
      outputs.push(this.decodeOutput(v, network))
    })

    let fee =
      inputs.reduce((pre, cur) => pre + cur.satoshis, 0) -
      outputs.reduce((pre, cur) => pre + cur.satoshis, 0)
    return {
      txId: tx.id,
      inputs,
      outputs,
      fee,
    }
  }
}
