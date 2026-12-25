internal import ExpoAppIntents
internal import ExpoModulesCore

/// Wires the App Intents of this app to expo-app-intents. The name of the class must stay as it is.
final class AppIntentsSetup: Module {
  public func definition() -> ExpoModulesCore.ModuleDefinition {
    Name("AppIntentsSetup")

    OnCreate {
      AppIntentDonationRegistry.shared.register("dayPlan", as: RunDayPlanIntent.self)

      Task {
        await AppIntentDispatcher.shared.setShortcutsRefreshHandler {
          AppShortcuts.updateAppShortcutParameters()
        }
        AppShortcuts.updateAppShortcutParameters()
      }
    }
  }
}
