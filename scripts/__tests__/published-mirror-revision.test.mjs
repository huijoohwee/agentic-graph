import assert from 'node:assert/strict'
import test from 'node:test'
import { digest } from '../lib/production-release-lifecycle-evidence.mjs'
import { expectedDeploymentCommit, isPublishedMirrorRevision } from '../lib/published-mirror-revision.mjs'

const repository = 'huijoohwee/huijoohwee'
const published = 'a'.repeat(40)
const sourceRevision = 'b'.repeat(40)
const receipt = { candidateDigest: 'c'.repeat(64), liveVerificationReceiptDigest: 'd'.repeat(64) }
const publication = { ...receipt, publicationIdentitiesDigest: digest({ repository, revision: published, ...receipt }) }

test('only the mirror commit in the publication receipt counts as published', () => {
  assert.equal(isPublishedMirrorRevision({ digest, publication, repository, revision: published }), true)
  assert.equal(isPublishedMirrorRevision({ digest, publication, repository, revision: sourceRevision }), false)
  assert.equal(isPublishedMirrorRevision({ digest, publication, repository: 'someone/else', revision: published }), false)
})

test('any other deployed commit must be the Graph source commit', () => {
  const expected = revision => expectedDeploymentCommit({ digest, publication, repository, revision, sourceRevision })
  assert.equal(expected(published), published)
  assert.equal(expected(sourceRevision), sourceRevision)
  assert.equal(expected('e'.repeat(40)), sourceRevision)
})
