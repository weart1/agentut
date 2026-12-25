# Plans the whole stack against an imaginary cloud (no account is needed) and checks the walls between its parts.
#   terraform init -backend=false && terraform test
mock_provider "aws" {
  override_during = plan
  source          = "../../mocks"
}
mock_provider "aws" {
  alias           = "us_away"
  override_during = plan
  source          = "../../mocks"
}
mock_provider "aws" {
  alias           = "eu"
  override_during = plan
  source          = "../../mocks/eu"
}
mock_provider "aws" {
  alias           = "eu_away"
  override_during = plan
  source          = "../../mocks/eu-away"
}

variables {
  accounts        = { platform = "111111111111", security = "222222222222", status = "333333333333" }
  domain          = "agentut.example"
  content_domain  = "agentut-files.example"
  zones           = { site = "ZSITE", content = "ZCONTENT", status = "ZSTATUS" }
  repository      = "owner/agentut"
  journal_bucket  = "agentut-journal"
  locked_vaults   = { us = "arn:aws:backup:us-west-2:222222222222:backup-vault:agentut-us", eu = "arn:aws:backup:eu-west-1:222222222222:backup-vault:agentut-eu" }
  people          = { "oncall@agentut.example" = "email" }
  identity        = { issuer = "https://id.example", authorization = "https://id.example/a", token = "https://id.example/t", userinfo = "https://id.example/u", client_id = "console" }
  identity_secret = "not-a-real-secret"
  staff_group     = "agentut-staff"
  mail_api_url    = "https://mail.example/send"
  push_relay_url  = "https://push.example/send"
  collector_image = "collector:1"
  antivirus_image = "antivirus:1"
  first_version   = "1.0.0"
}

run "plan" {
  command = plan
  assert {
    condition     = output.checks.practice_closed
    error_message = "Production must not show sign-in codes or take practice money"
  }
  assert {
    condition     = output.checks.balancers_inside
    error_message = "A load balancer got a public address"
  }
  assert {
    condition     = output.checks.databases_hidden
    error_message = "A database must be closed for the internet, encrypted, in two zones and protected from deletion"
  }
  assert {
    condition     = output.checks.eu_database_in_eu && output.checks.eu_copies_in_eu
    error_message = "Content of the EU left the EU"
  }
  assert {
    condition     = output.checks.nobody_calls_workers
    error_message = "Workers must not listen to anyone"
  }
  assert {
    condition     = output.checks.traffic_encrypted
    error_message = "The cloud must refuse connections without encryption"
  }
  assert {
    condition     = output.checks.only_these_open_the_vault == toset(["agentut-api", "agentut-console-api", "agentut-worker"])
    error_message = "Another part got the right to open secrets of people"
  }
  assert {
    condition     = output.checks.pools == { common = "common" }
    error_message = "The common workers must not take tasks of companies that have their own machines"
  }
  assert {
    condition     = output.checks.company_keys_named
    error_message = "A foreign key may be used only with the name of the company, and never one of our account"
  }
}

run "own_machines" {
  command = plan
  variables { dedicated = { "7d3c1f0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f" = { machines = 2 } } }
  assert {
    condition     = output.checks.pools == { common = "common", "7d3c1f0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f" = "org:7d3c1f0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f" }
    error_message = "The machines of a company take only its tasks"
  }
  assert {
    condition     = output.checks.nobody_calls_workers && contains(output.checks.only_these_open_the_vault, "agentut-own-7d3c1f0e")
    error_message = "The machines of a company have the same walls as the common ones"
  }
}

run "test_copy" {
  command = plan
  variables { stage = "test" }
  assert {
    condition     = !output.checks.practice_closed && output.checks.databases_hidden && output.checks.balancers_inside
    error_message = "The test copy has a practice bank and the same walls"
  }
}
