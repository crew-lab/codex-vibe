.PHONY: push push-branch deploy-key

PUSH_REMOTE ?= git@github.com:crew-lab/codex-vibe.git
DEPLOY_KEY ?= $(HOME)/.ssh/crew-lab-codex-vibe-deploy

GIT_WITH_KEY = GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -i "$(DEPLOY_KEY)" -o IdentitiesOnly=yes' git

deploy-key:
	@test -r "$(DEPLOY_KEY)" || { echo 'No deploy key at $(DEPLOY_KEY): add a write deploy key to crew-lab/codex-vibe and save its private key there, or set DEPLOY_KEY=<path>' >&2; exit 2; }

push: deploy-key
	@$(GIT_WITH_KEY) push "$(PUSH_REMOTE)" refs/heads/main:refs/heads/main

push-branch: deploy-key
	@test -n "$(BRANCH)" || { echo 'Usage: make push-branch BRANCH=<name>' >&2; exit 2; }
	@test "$(BRANCH)" != main || { echo 'Use make push for main' >&2; exit 2; }
	@git check-ref-format --branch "$(BRANCH)" >/dev/null
	@git rev-parse --verify --quiet "refs/heads/$(BRANCH)" >/dev/null || { echo 'No local branch $(BRANCH)' >&2; exit 2; }
	@$(GIT_WITH_KEY) push "$(PUSH_REMOTE)" "refs/heads/$(BRANCH):refs/heads/$(BRANCH)"
