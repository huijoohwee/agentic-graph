// A publication receipt fingerprints the mirror commit its release published.
export const isPublishedMirrorRevision = ({ digest, publication, repository, revision }) => digest({
  repository, revision, candidateDigest: publication.candidateDigest,
  liveVerificationReceiptDigest: publication.liveVerificationReceiptDigest,
}) === publication.publicationIdentitiesDigest

// Pages records the commit it deployed. Releases deploy the mirror commit they
// publish; earlier ones deployed the Graph source commit. Nothing else is valid.
export const expectedDeploymentCommit = ({ digest, publication, repository, revision, sourceRevision }) =>
  isPublishedMirrorRevision({ digest, publication, repository, revision }) ? revision : sourceRevision
