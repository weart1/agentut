# The status page must not depend on the account and the region of the platform.
mock_provider "aws" {
  override_during = plan
  source          = "../../mocks"
}
mock_provider "aws" {
  alias           = "global"
  override_during = plan
  source          = "../../mocks"
}

variables {
  accounts     = { platform = "111111111111", security = "222222222222", status = "333333333333" }
  domain       = "agentut.example"
  zones        = { site = "ZSITE", content = "ZCONTENT", status = "ZSTATUS" }
  status_image = "status:1"
  people       = { "oncall@agentut.example" = "email" }
}

run "plan" {
  command = plan
  assert {
    condition     = var.accounts.status != var.accounts.platform && module.edge.internal && !module.status.vault
    error_message = "The status page must live apart and know no secrets"
  }
}
