#!/usr/bin/env bash
# Keyless GitHub → Google Cloud deploys (Workload Identity Federation) and a
# least-privilege runtime service account for the TBT Cloud Run services.
#
#   bash infra/gcp/setup-wif.sh                    # print the WIF plan, change nothing
#   bash infra/gcp/setup-wif.sh --apply            # create the WIF pool/provider + binding
#   bash infra/gcp/setup-wif.sh --runtime          # print the runtime-SA plan, change nothing
#   bash infra/gcp/setup-wif.sh --runtime --apply  # create tbt-runtime + its grants
#
# Safe to run more than once: every step checks before it creates or grants.
# Nothing here deletes keys, removes roles or touches running services.
#
# After --apply, set these GitHub repository variables (Settings → Secrets and
# variables → Actions → Variables). The workflows switch over only when they exist:
#   GCP_WIF_PROVIDER  = the provider resource name printed at the end
#   GCP_RUNTIME_SA    = tbt-runtime@tbt-lms-platform.iam.gserviceaccount.com
#                       (staging deploys only; production comes in a later PR)
set -euo pipefail

PROJECT_ID="tbt-lms-platform"
PROJECT_NUMBER="464464507912"
POOL_ID="github"
PROVIDER_ID="github-actions"
DEPLOY_SA="github-actions@${PROJECT_ID}.iam.gserviceaccount.com"
RUNTIME_SA_NAME="tbt-runtime"
RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
# The only repository allowed to use the pool (the origin remote of this repo).
GITHUB_REPOS=("relentronofficial/admin")

APPLY=false
RUNTIME=false
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=true ;;
    --runtime) RUNTIME=true ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $arg" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKFLOWS_DIR="${SCRIPT_DIR}/../../.github/workflows"

run() {
  # Print every command; execute it only with --apply.
  printf '  $'; printf ' %q' "$@"; printf '\n'
  if [ "$APPLY" = true ]; then "$@"; fi
}

exists() { "$@" >/dev/null 2>&1; }

repo_condition() {
  local cond="" r
  for r in "${GITHUB_REPOS[@]}"; do
    [ -n "$cond" ] && cond+=" || "
    cond+="assertion.repository == '${r}'"
  done
  printf '%s' "$cond"
}

if [ "$APPLY" = true ]; then echo "MODE: APPLY (changes will be made in ${PROJECT_ID})"; else echo "MODE: PLAN ONLY (add --apply to make these changes)"; fi
echo

if [ "$RUNTIME" = false ]; then
  echo "== Phase 1: keyless CI for ${DEPLOY_SA}"

  if exists gcloud iam workload-identity-pools describe "$POOL_ID" --project="$PROJECT_ID" --location=global; then
    echo "  pool '${POOL_ID}' already exists"
  else
    run gcloud iam workload-identity-pools create "$POOL_ID" \
      --project="$PROJECT_ID" --location=global \
      --display-name="GitHub Actions"
  fi

  if exists gcloud iam workload-identity-pools providers describe "$PROVIDER_ID" --project="$PROJECT_ID" --location=global --workload-identity-pool="$POOL_ID"; then
    echo "  provider '${PROVIDER_ID}' already exists (attribute condition left as is)"
  else
    run gcloud iam workload-identity-pools providers create-oidc "$PROVIDER_ID" \
      --project="$PROJECT_ID" --location=global \
      --workload-identity-pool="$POOL_ID" \
      --display-name="GitHub Actions OIDC" \
      --issuer-uri="https://token.actions.githubusercontent.com" \
      --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
      --attribute-condition="$(repo_condition)"
  fi

  for r in "${GITHUB_REPOS[@]}"; do
    member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/attribute.repository/${r}"
    run gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" \
      --project="$PROJECT_ID" \
      --role="roles/iam.workloadIdentityUser" \
      --member="$member" --condition=None
  done

  echo
  echo "Then set the GitHub repository variable:"
  echo "  GCP_WIF_PROVIDER = projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/providers/${PROVIDER_ID}"
  echo "Run one deploy. When it succeeds, DISABLE (not delete) the old JSON keys:"
  echo "  gcloud iam service-accounts keys list --iam-account=${DEPLOY_SA} --managed-by=user"
  echo "  gcloud iam service-accounts keys disable <KEY_ID> --iam-account=${DEPLOY_SA}"
  echo "Delete them and the GCP_SA_KEY secret only after 7 quiet days."
  exit 0
fi

echo "== Phase 2: runtime service account ${RUNTIME_SA}"

if exists gcloud iam service-accounts describe "$RUNTIME_SA" --project="$PROJECT_ID"; then
  echo "  ${RUNTIME_SA} already exists"
else
  run gcloud iam service-accounts create "$RUNTIME_SA_NAME" \
    --project="$PROJECT_ID" \
    --display-name="TBT Cloud Run runtime (least privilege)"
fi

# Project-level roles the services need at runtime. The backend uses no other
# Google API (no Cloud Storage, Pub/Sub, Tasks or Secret Manager client in
# backend/src); files go to Cloudflare R2 and Firebase uses its own key.
for role in roles/cloudsql.client roles/logging.logWriter roles/monitoring.metricWriter roles/cloudtrace.agent; do
  run gcloud projects add-iam-policy-binding "$PROJECT_ID" \
    --member="serviceAccount:${RUNTIME_SA}" --role="$role" --condition=None
done

# Secret access is granted per secret: exactly the ones the deploy workflows mount.
mapfile -t SECRETS < <(grep -ohE '=(prod|stg)-[A-Za-z0-9_]+:latest' "$WORKFLOWS_DIR"/ci-cd.yml "$WORKFLOWS_DIR"/deploy-staging.yml \
  | sed -E 's/^=//; s/:latest$//' | sort -u)
echo "  ${#SECRETS[@]} secrets mounted by the workflows"
for s in "${SECRETS[@]}"; do
  run gcloud secrets add-iam-policy-binding "$s" \
    --project="$PROJECT_ID" \
    --member="serviceAccount:${RUNTIME_SA}" \
    --role="roles/secretmanager.secretAccessor"
done

# The deploy account may act as tbt-runtime only (not every service account).
run gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${DEPLOY_SA}" \
  --role="roles/iam.serviceAccountUser"

echo
echo "Then set the GitHub repository variable GCP_RUNTIME_SA=${RUNTIME_SA}."
echo "Staging deploys will run as it; production stays on the default account."
echo "Watch staging logs for PERMISSION_DENIED for 48 h before switching production."
