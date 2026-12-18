import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        let win = UIWindow(frame: UIScreen.main.bounds)
        win.backgroundColor = UIColor(red: 12/255, green: 11/255, blue: 16/255, alpha: 1)
        win.rootViewController = ViewController()
        win.makeKeyAndVisible()
        self.window = win
        UIApplication.shared.isIdleTimerDisabled = true
        return true
    }
}
