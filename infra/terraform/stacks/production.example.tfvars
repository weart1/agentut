# Copy to production.tfvars (it is not kept in git) and fill in. Nothing here is a secret except identity_secret:
# give that one as TF_VAR_identity_secret.
accounts       = { platform = "111111111111", security = "222222222222", status = "333333333333" }
domain         = "agentut.example"
content_domain = "agentut-files.example"
zones          = { site = "Z0000000SITE", content = "Z0000000CONTENT", status = "Z0000000STATUS" }
repository     = "owner/agentut"
journal_bucket = "agentut-journal-222222222222"
locked_vaults  = { us = "arn:aws:backup:us-west-2:222222222222:backup-vault:agentut-us", eu = "arn:aws:backup:eu-west-1:222222222222:backup-vault:agentut-eu" }
people         = { "https://events.pagerduty.example/integration/key" = "https", "oncall@agentut.example" = "email" }
identity = {
  issuer        = "https://login.agentut.example"
  authorization = "https://login.agentut.example/oauth2/authorize"
  token         = "https://login.agentut.example/oauth2/token"
  userinfo      = "https://login.agentut.example/oauth2/userinfo"
  client_id     = "agentut-console"
}
staff_group     = "agentut-staff"
mail_api_url    = "https://mail.example/v1/send"
push_relay_url  = "https://push.example/v1/send"
collector_image = "public.ecr.aws/aws-observability/aws-otel-collector:v0.45.1"
antivirus_image = "public.ecr.aws/docker/library/clamav:1.4"
status_image    = "111111111111.dkr.ecr.us-east-1.amazonaws.com/agentut/status:1.0.0"
first_version   = "1.0.0"
