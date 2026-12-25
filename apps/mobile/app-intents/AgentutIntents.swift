import AppIntents
internal import ExpoAppIntents

/// "Run the day plan". The plan only reads, so Siri may start it. The app opens and shows the result.
struct RunDayPlanIntent: AppIntent {
  static let title: LocalizedStringResource = "Run the day plan"
  static let description = IntentDescription("Asks your planning agent for the plan of today.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "dayPlan")
    return .result()
  }
}

extension RunDayPlanIntent: DonatableAppIntent {}

/// Opens the list of waiting decisions. A decision itself is never made by voice: it needs a look at the exact text.
struct OpenApprovalsIntent: AppIntent {
  static let title: LocalizedStringResource = "Show waiting decisions"
  static let description = IntentDescription("Opens the actions of agents that wait for your approval.")
  static let openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    await AppIntentDispatcher.shared.dispatch(name: "approvals")
    return .result()
  }
}

struct AppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: RunDayPlanIntent(),
      phrases: ["Run the day plan in \(.applicationName)", "Plan my day with \(.applicationName)"],
      shortTitle: "Run the day plan",
      systemImageName: "calendar"
    )
    AppShortcut(
      intent: OpenApprovalsIntent(),
      phrases: ["Show waiting decisions in \(.applicationName)", "What needs my approval in \(.applicationName)"],
      shortTitle: "Waiting decisions",
      systemImageName: "hand.raised"
    )
  }
}
