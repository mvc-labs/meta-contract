/**
 * Reproducible build check for the compiled contract artifacts.
 *
 * Compiles every contract and library of src/mcp01/contract and src/mcp02/contract into a
 * temporary directory and compares the result with the descriptor committed under
 * contract-desc. Nothing inside the repository is written, so the frozen descriptors are safe.
 *
 * The descriptors were built with scryptc 1.19.0+commit.72eaeba. Install it with
 *   npx mvc-scrypt download 1.19.0
 * or point at a binary explicitly:
 *   yarn verify-contracts --scryptc /path/to/scryptc
 *
 * The contracts that are still issued (NFT v3, the Market V2 contracts and FT v3) and every
 * library with a descriptor have to reproduce exactly, otherwise the check fails. The retired
 * v1/v2 contracts are only reported: their descriptors were built from the library sources
 * before the C-1 hardening and are kept as frozen history.
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync } = require('child_process')
const { compile } = require('mvc-scrypt')
const { findCompiler } = require('mvc-scrypt/dist/findCompiler')

const ROOT = path.join(__dirname, '..')
const PROTOCOLS = ['mcp01', 'mcp02']
const COMPILER_RELEASE = '1.19.0'
const COMPILER_VERSION = `${COMPILER_RELEASE}+commit.72eaeba`

// Descriptors that have to reproduce, by name without the _desc.json suffix
const REQUIRED = {
  mcp01: [
    'nft-v3',
    'nftGenesis-v3',
    'nftUnlockContractCheck-v3',
    'nftUnlockContractCheck-v3_6',
    'nftUnlockContractCheck-v3_10',
    'nftUnlockContractCheck-v3_20',
    'nftUnlockContractCheck-v3_100',
    'nftSellForSpaceV2',
    'nftSellForTokenV2',
    'tokenBuyForNftV2',
  ],
  mcp02: [
    'token-v3',
    'tokenGenesis-v3',
    'tokenTransferCheck-v3',
    'tokenTransferCheck-v3_6To6',
    'tokenTransferCheck-v3_10To10',
    'tokenTransferCheck-v3_20To3',
    'tokenTransferCheck-v3_3To100',
    'tokenUnlockContractCheck-v3',
    'tokenUnlockContractCheck-v3_4To8',
    'tokenUnlockContractCheck-v3_8To12',
    'tokenUnlockContractCheck-v3_3To100',
    'tokenUnlockContractCheck-v3_20To5',
  ],
}

// FT v3 loads the hardened unlock checks from the -v3 descriptors. The un-suffixed descriptors
// belong to the retired v2 tokens and have no source anymore.
const DESCRIPTOR_OF = {
  mcp02: {
    tokenUnlockContractCheck: 'tokenUnlockContractCheck-v3',
    tokenUnlockContractCheck_4To8: 'tokenUnlockContractCheck-v3_4To8',
    tokenUnlockContractCheck_8To12: 'tokenUnlockContractCheck-v3_8To12',
    tokenUnlockContractCheck_3To100: 'tokenUnlockContractCheck-v3_3To100',
    tokenUnlockContractCheck_20To5: 'tokenUnlockContractCheck-v3_20To5',
  },
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function checkSource(protocol, sourcePath, outputDir, scryptc, required) {
  const name = path.basename(sourcePath, '.scrypt')
  const isContract = /^contract /m.test(fs.readFileSync(sourcePath, 'utf8'))
  const descriptor = (DESCRIPTOR_OF[protocol] || {})[name] || name
  const descriptorPath = path.join(ROOT, 'src', protocol, 'contract-desc', `${descriptor}_desc.json`)
  const label = `${protocol} ${path.relative(path.join(ROOT, 'src', protocol, 'contract'), sourcePath)}`

  let kind
  if (!isContract) kind = 'library'
  else if (required.has(descriptor)) kind = 'required'
  else kind = 'legacy'
  const committed = fs.existsSync(descriptorPath) ? JSON.parse(fs.readFileSync(descriptorPath, 'utf8')) : null
  // the Market V2 libraries embed their types, a library without a descriptor is not checked
  if (!committed && kind === 'library') return null

  let fresh
  try {
    const result = compile({ path: sourcePath }, { desc: true, outputDir, cmdPrefix: scryptc })
    if (result.errors.length > 0) {
      throw new Error(
        String(result.errors[0].msg || result.errors[0].message || 'compile error').split('\n')[0]
      )
    }
    fresh = result.toDesc()
  } catch (e) {
    return { label, descriptor, kind, error: committed ? e.message : 'no committed descriptor' }
  }

  // libraries carry no code, only the type definitions the sdk builds unlocking scripts with
  const fields = isContract ? ['hex', 'abi', 'structs', 'library', 'alias'] : ['structs', 'library', 'alias']
  const differing = fields.filter((field) => !same(fresh[field], committed[field]))
  return {
    label,
    descriptor,
    kind,
    identical: differing.length === 0,
    detail: differing.join(', '),
    sameSource: fresh.md5 === committed.md5,
  }
}

function main() {
  let scryptc
  try {
    scryptc = findCompiler()
  } catch (e) {
    // mvc-scrypt crashes instead of printing its "No sCrypt compiler found" message, see the header for how to install it
    console.log(`No sCrypt compiler found: run \`npx mvc-scrypt download ${COMPILER_RELEASE}\` first.`)
    process.exit(1)
  }
  // findCompiler falls back to any scryptc it can find, only the one the descriptors were built with reproduces them
  const version = /Version:\s*(\S+)/.exec(execSync(`"${scryptc}" version`).toString())
  if (!version || version[1] !== COMPILER_VERSION) {
    console.log(`${scryptc} is scryptc ${version ? version[1] : 'of an unknown version'}`)
    console.log(`The descriptors were built with ${COMPILER_VERSION}, pass it with --scryptc.`)
    process.exit(1)
  }
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-contract-verify-'))
  let failures = 0
  const verified = new Set()

  for (const protocol of PROTOCOLS) {
    const contractDir = path.join(ROOT, 'src', protocol, 'contract')
    const required = new Set(REQUIRED[protocol])
    const sources = walk(contractDir).filter((f) => f.endsWith('.scrypt'))

    for (const source of sources) {
      const r = checkSource(protocol, source, outputDir, scryptc, required)
      if (r === null) continue
      const row = `${r.label.padEnd(52)} ${(r.descriptor + ':').padEnd(40)}`
      if (r.error) {
        console.log(`${row} FAILED TO COMPILE: ${r.error}`)
        if (r.kind !== 'legacy') failures++
      } else if (r.kind === 'legacy') {
        console.log(`${row} ${r.identical ? 'identical' : `differs (${r.detail})`} - retired, frozen`)
        continue
      } else {
        if (r.kind === 'required') verified.add(`${protocol}/${r.descriptor}`)
        const note = r.identical && !r.sameSource ? ' (source text differs from the built one)' : ''
        console.log(`${row} ${r.identical ? 'identical' : `DIFFERS in ${r.detail}`}${note}`)
        if (!r.identical) failures++
      }
    }

    for (const descriptor of REQUIRED[protocol]) {
      if (!verified.has(`${protocol}/${descriptor}`)) {
        console.log(`${protocol} ${descriptor}: required descriptor has no source to compile`)
        failures++
      }
    }
  }

  fs.rmSync(outputDir, { recursive: true, force: true })
  console.log(
    failures === 0 ? '\nAll issued contracts reproduce from the sources.' : `\n${failures} problem(s) found.`
  )
  process.exit(failures === 0 ? 0 : 1)
}

main()
