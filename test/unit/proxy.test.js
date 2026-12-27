import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import Kraken from 'kraken-api-client'
import {
  createSocksAgent,
  maskProxySecrets,
  maskProxyUri,
  parseSocksProxyUri,
  SUPPORTED_SOCKS_PROTOCOLS,
} from '../../src/proxy.js'

describe('SOCKS proxy configuration', function () {
  it('accepts every supported scheme and parses host, port and credentials', function () {
    for (const protocol of SUPPORTED_SOCKS_PROTOCOLS) {
      const scheme = protocol.replace(':', '')
      assert.deepEqual(
        parseSocksProxyUri(`${scheme}://user:secret@proxy.example.com:1080`),
        { protocol, host: 'proxy.example.com', port: 1080 },
      )
    }
  })

  it('rejects invalid settings without exposing credentials', function () {
    const invalid = [
      undefined,
      null,
      '',
      '   ',
      1080,
      'not a uri',
      'http://proxy.example.com:8080',
      'socks5://',
      'socks5://proxy.example.com',
      'socks5://user:supersecret@proxy.example.com',
      'socks5://proxy.example.com:0',
      'socks5://proxy.example.com:70000',
    ]

    for (const value of invalid) {
      assert.throws(
        () => parseSocksProxyUri(value),
        (error) => {
          assert.match(error.message, /Invalid socksProxyUri/)
          assert.ok(!error.message.includes('supersecret'))
          return true
        },
      )
    }
  })

  it('masks complete userinfo, including passwords containing @', function () {
    assert.equal(
      maskProxyUri('socks5://user:secret@127.0.0.1:1080'),
      'socks5://***:***@127.0.0.1:1080',
    )
    assert.equal(
      maskProxyUri('socks5://user:pa@ss@proxy.example.com:1080'),
      'socks5://***:***@proxy.example.com:1080',
    )
    assert.equal(
      maskProxyUri('socks5://user:secret@host:1080/proxy@path'),
      'socks5://***:***@host:1080/proxy@path',
    )
  })

  it('masks proxy URIs and raw userinfo in arbitrary diagnostics', function () {
    const uri = 'socks5://user:pa@ss@127.0.0.1:1080'
    const fromUri = maskProxySecrets(`connect ECONNREFUSED ${uri}`, uri)
    const fromUserinfo = maskProxySecrets('authentication failed for user:pa@ss@127.0.0.1', uri)

    assert.ok(!fromUri.includes('pa@ss'))
    assert.ok(!fromUserinfo.includes('pa@ss'))
    assert.match(fromUri, /\*\*\*:\*\*\*@127\.0\.0\.1:1080/)
  })

  it('fails at client construction and never exposes the proxy password', function () {
    const socksProxyUri = 'socks5://user:pa@ss@proxy.example.com'
    assert.throws(
      () => new Kraken({ socksProxyUri }),
      {
        message: 'Invalid socksProxyUri: an explicit port is required (e.g. socks5://host:1080).',
      },
    )
  })

  it('omits the URI from configuration errors even when credentials contain whitespace', function () {
    assert.throws(
      () => new Kraken({ socksProxyUri: 'socks5://user:test password@proxy.example.com' }),
      {
        message: 'Invalid socksProxyUri: an explicit port is required (e.g. socks5://host:1080).',
      },
    )
  })

  it('reports agent initialization failures using a fixed diagnostic', function () {
    assert.throws(
      () => new Kraken({ socksProxyUri: 'socks5://user:test%password@proxy.example.com:1080' }),
      {
        message: 'Invalid socksProxyUri: could not initialize the SOCKS proxy agent. Check the URI and credential encoding.',
      },
    )
  })

  it('creates a keep-alive agent for valid URIs', function () {
    const agent = createSocksAgent('socks5://127.0.0.1:1080')
    assert.equal(agent.keepAlive, true)
    assert.throws(() => createSocksAgent('ftp://127.0.0.1:1080'), /Invalid socksProxyUri/)
  })
})
