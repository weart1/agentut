# Facts about the plan that tests/walls.tftest.hcl checks at every build.
output "checks" {
  value = {
    practice_closed      = !anytrue([for k in ["DEV_LOGIN", "NODE_ENV"] : contains(keys(local.server), k)]) && local.server.PAYMENT_MODE == "stripe"
    balancers_inside     = module.edge.internal && module.door.internal
    databases_hidden     = alltrue([for d in [module.database, module.content_us, module.content_eu] : d.safe])
    eu_database_in_eu    = module.content_eu.region == "eu-central-1"
    eu_copies_in_eu      = module.backup_eu.away_region == "eu-west-1" && strcontains(var.locked_vaults.eu, ":eu-")
    nobody_calls_workers = alltrue([for m in concat([module.workers], values(module.own_workers)) : m.listens_to == 0])
    pools                = merge({ common = module.workers.pool }, { for id, m in module.own_workers : id => m.pool })
    company_keys_named   = try(local.company_keys.Condition.StringLike["kms:EncryptionContext:owner"] == "org:*" && local.company_keys.Condition.StringNotEquals["aws:ResourceAccount"] == var.accounts.platform, false)
    traffic_encrypted    = module.network.encryption == "enforce" && module.network_eu.encryption == "enforce"
    only_these_open_the_vault = toset(concat(
      [for name, open in { agentut-web = module.web.vault, agentut-api = module.api.vault, agentut-admin = module.admin.vault, agentut-console-api = module.console_api.vault } : name if open],
      ["agentut-worker"], [for id, m in module.own_workers : m.group],
    ))
  }
}
