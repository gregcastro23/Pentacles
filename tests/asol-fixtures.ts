import { BorshAccountsCoder, BN } from '@coral-xyz/anchor'
import { Keypair } from '@solana/web3.js'
import idl from '../src/idl/asol_program.json'
import { ASOL_PROGRAM_ID, asolProgramConfig, asolEsmsMints, asolClusterDomain, chainFor } from '../src/web3/chains.js'
export const coder = new BorshAccountsCoder(idl as any)
export const bn = (v: bigint | number | string) => new BN(v.toString())
export const caip2 = 'solana:devnet'
export async function fixture() {
  const holder = Keypair.generate(), attestor = Keypair.generate(), rows = new Map<string, any>()
  const config = { version: 1, admin: Keypair.generate().publicKey, attestor: attestor.publicKey, pauser: Keypair.generate().publicKey, cluster_domain: [...asolClusterDomain(caip2)], pause_claims: false, pause_redemptions: false, bump: 1 }
  const put = async (address: any, name: string, row: any) => rows.set(address.toBase58(), { owner: ASOL_PROGRAM_ID, data: await coder.encode(name, row) })
  await put(asolProgramConfig(), 'ProgramConfig', config)
  const connection = { getGenesisHash: async () => chainFor(caip2).genesisHash, getAccountInfo: async (address: any) => address.equals(ASOL_PROGRAM_ID) ? { executable: true } : rows.get(address.toBase58()) ?? null, getMultipleAccountsInfo: async (addresses: any[]) => addresses.map(a => rows.get(a.toBase58()) ?? null) }
  const metadata = { programId: ASOL_PROGRAM_ID.toBase58(), caip2, cluster: 'devnet', clusterDomain: Buffer.from(config.cluster_domain).toString('hex'), esmsMints: Object.fromEntries(['spirit', 'essence', 'matter', 'substance'].map((n, i) => [n, asolEsmsMints()[i].toBase58()])) }
  return { holder, attestor, rows, config, connection, metadata, put }
}
