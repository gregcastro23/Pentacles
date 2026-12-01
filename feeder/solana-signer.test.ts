import { expect, test } from 'bun:test'
import { Keypair } from '@solana/web3.js'
import { SignCommand } from '@aws-sdk/client-kms'
import nacl from 'tweetnacl'
import { KmsSolanaSigner } from './solana-signer'

test('AWS KMS signs raw Solana messages using pure Ed25519', async () => {
  const key = Keypair.generate()
  const message = new TextEncoder().encode('ASOL signing contract')
  const signer = new KmsSolanaSigner({
    provider: 'aws', keyId: 'test-key', publicKey: key.publicKey,
    awsClient: { async send(command) {
      expect(command).toBeInstanceOf(SignCommand)
      expect((command as SignCommand).input).toEqual({
        KeyId: 'test-key', Message: message, MessageType: 'RAW', SigningAlgorithm: 'ED25519_SHA_512',
      })
      return { Signature: nacl.sign.detached(message, key.secretKey) }
    } },
  })
  expect(nacl.sign.detached.verify(message, await signer.signMessage(message), key.publicKey.toBytes())).toBe(true)
})
