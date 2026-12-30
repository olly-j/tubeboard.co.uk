# TB-157 website release request

This review copy lives outside GitHub's workflow directory. CI checks the two shell steps with public test inputs. It has no deployment command or production access. Leave it here until the separate release controls are in place and approved.

## What the approver sees

An independent dispatcher commits to one private release plan. The only dispatch input is its lowercase SHA-256 digest. The independent operator must first give the owner the plan, its digest, the public source and layer, the expected previous release, the permitted recovery and the expiry. A digest alone is insufficient for review.

The first job binds the digest to this repository, protected main, workflow revision, run, dispatcher, [service source](https://github.com/olly-j/tubeboard.co.uk/pull/61) and [verified layer](https://github.com/olly-j/My-Train-Times-website-/pull/33). The owner must compare the job summary with the independently calculated request before approving that exact run. The review job records the request only. No job checks out code, uses a deployment credential or changes the service.

## Conditions before activation

1. Verify the existing service checks and all related source pins, including subsequent changes to main. Keep the immutable website subject separate from the workflow revision. Verify both complete image manifests and layers and the public layer provenance.
2. Establish an independently controlled dispatch identity and one release custodian. The repository variable is a consistency check. The custodian must independently pin the dispatcher, repository, workflow and owner identities. Reject any principal able to change those controls from the session requesting execution.
3. Before moving this file, independently verify a pre-existing protected environment restricted to main, with only the owner as final reviewer, self-approval forbidden and admin bypass disabled. Referencing a missing environment can create one without protections. Stop if protection or independent control cannot be verified. Activation requires a separate reviewed change.
4. Verify approval directly against the protected environment's review history for this run and attempt. Reject stale, ambiguous, revoked, repeated or out-of-order events. Recheck the job, approval, settings, environment, exact source and lease immediately before any operation. Never trust a screenshot, summary, variable or caller-supplied approval flag as authorization.

## Independent execution contract

The private commitment covers a fresh nonce, action, immutable source and workflow identities, custody proofs, image pair, expected instance and configuration, protected volume, operator, policy, expiry and rollback conditions. Keep this material outside the repository and job output. Hash the exact sealed bytes. Reject any drift. An operator must allow only a previously recorded, unspent commitment and the one reviewed run bound to it.

The custodian must enforce exclusive ownership and durably consume that commitment once before the effect. Preserve every existing traffic, timing, service, route, association and continuous custody check. A concurrency group cannot provide durable single use. Losing contact, cancellation or a crash after consumption requires readback and reconciliation. Never automatically send the operation again. Restore only after a confirmed failed switch and an independently witnessed recovery decision against the new instance. Recheck the full restored release before closing custody. An uncertain or unhealthy restoration requires incident handling.

This draft leaves the current production procedure in force. The owner must separately authorize any operational changes and the actual attended launch.
