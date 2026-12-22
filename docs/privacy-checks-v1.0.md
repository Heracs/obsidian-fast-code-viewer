# Contributor privacy checks v1.0

Use a public alias and your own GitHub-provided noreply address for both author and committer. Set them with `git config --local user.name` and `git config --local user.email`, supplying each value as its final argument. Check any existing hooks before opting in with `git config --local core.hooksPath .githooks`. Each clone needs its own configuration. The hooks require Node.js and Git, without an npm install.

- Pre-commit checks the effective identities and staged file versions. Commit-msg checks the message.
- Pre-push scans the full history of each outgoing commit. Deletions are skipped. Annotated tag objects require separate review and are blocked by this hook.
- Run `npm run privacy` in a full checkout to check the history of HEAD. CI runs the same check after upload. Local hooks are the first opportunity to catch mistakes before upload.

Use synthetic examples in source and generate XML locally. The checks reject raw XML files, generated results, archives, common credential files, non-regular files, non-UTF-8 or NUL-containing data, and files larger than 1 MiB. They look for personal paths, email addresses outside the GitHub noreply formats, and common secret patterns. Findings show categories and object identifiers without printing matching text.

For project-specific words, add one literal per line to the local file located by `git rev-parse --git-path info/fcv-private-terms`. Keep it readable only by its owner. The file stays out of commits and is unavailable to CI. Checks cannot recognize every name, encoded payload or secret. Review staged changes, commit details and generated artifacts separately.
