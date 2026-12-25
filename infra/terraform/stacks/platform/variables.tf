variable "accounts" {
  type        = object({ platform = string, security = string, status = string })
  description = "Numbers of the three AWS accounts"
}
variable "domain" { type = string }
variable "content_domain" {
  type        = string
  description = "A second domain for files and pages of agents, so that their code never sees cookies of the site"
}
variable "zones" {
  type        = object({ site = string, content = string, status = string })
  description = "Route 53 zones"
}
variable "repository" {
  type        = string
  description = "owner/name on GitHub"
}
variable "stage" {
  type        = string
  default     = "production"
  description = "Name of the environment in GitHub: production, or test for the copy that every release goes to first"
  validation {
    condition     = contains(["production", "test"], var.stage)
    error_message = "production or test"
  }
}
variable "journal_bucket" { type = string }
variable "locked_vaults" {
  type        = object({ us = string, eu = string })
  description = "Output vaults of stacks/security"
}
variable "people" {
  type        = map(string)
  description = "Who is told about trouble: address and protocol"
}
variable "identity" {
  type = object({ issuer = string, authorization = string, token = string, userinfo = string, client_id = string })
}
variable "identity_secret" {
  type      = string
  sensitive = true
}
variable "staff_group" { type = string }
variable "connections" {
  type        = list(string)
  default     = []
  description = "Names of optional secrets that are filled in: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_PLAY_KEY…"
}
variable "agent_keys_generation" {
  type        = number
  default     = 1
  description = "One more makes new keys for signatures of agents. The order of steps is in docs/runbooks/keys.md."
}
variable "previous_agent_keys" {
  type        = object({ build = list(string), release = list(string) })
  default     = { build = [], release = [] }
  description = "Public halves of the keys before the last change. Their signatures count until dist/scripts/resign.js has worked."
}
variable "site_environment" {
  type        = map(string)
  default     = {}
  description = "APP_STORE_URL, GOOGLE_PLAY_URL, APPLE_APP_ID (team.bundle), ANDROID_PACKAGE and ANDROID_CERT_SHA256 after the apps are in the stores, DESKTOP_FEED_URL for the page with downloads"
}
variable "mail_api_url" { type = string }
variable "push_relay_url" { type = string }
variable "android_passkey_origin" {
  type    = string
  default = ""
}
variable "app_checks" {
  type        = object({ apple_app_id = optional(string, ""), google_cloud_project = optional(string, "") })
  default     = {}
  description = "Team and bundle of the iOS app and the number of the project in Google Cloud. After that payouts work only from an app that Apple or Google call genuine. Android also needs GOOGLE_PLAY_KEY in connections."
}
variable "collector_image" { type = string }
variable "antivirus_image" { type = string }
variable "first_version" {
  type        = string
  description = "Tag of the build for the very first start. Later versions come from scripts/rollout.mjs."
}
variable "sizes" {
  type = object({ web = number, api = number, workers = number, worker_type = string, runs_per_worker = number, database = string, content = string })
  # Launch: 10,000 people, 20,000 runs a day, 200 runs at the same time, with one worker lost.
  default = { web = 3, api = 3, workers = 3, worker_type = "c6i.metal", runs_per_worker = 100, database = "db.r7g.xlarge", content = "db.r7g.large" }
}
variable "dedicated" {
  type        = map(object({ machines = number, type = optional(string), runs_per_machine = optional(number) }))
  default     = {}
  description = "Machines for one company only: number of the company from the console and how many. Two is the least that survives the loss of a zone."
  validation {
    condition     = alltrue([for id, d in var.dedicated : can(regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", id)) && d.machines >= 1])
    error_message = "The key is the number of a company (a UUID), machines is 1 or more"
  }
}
