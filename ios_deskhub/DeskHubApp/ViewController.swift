import UIKit
import WebKit

final class ViewController: UIViewController, WKScriptMessageHandler {
    private let serverHost = "192.168.0.198"
    private let serverPort = 1987
    private var webView: WKWebView!
    private var camView: NativeCamView!

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 12/255, green: 11/255, blue: 16/255, alpha: 1)

        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.userContentController.add(self, name: "nativeCam")

        webView = WKWebView(frame: view.bounds, configuration: cfg)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        if #available(iOS 11.0, *) {
            webView.scrollView.contentInsetAdjustmentBehavior = .never
        }
        view.addSubview(webView)

        camView = NativeCamView(host: serverHost, port: serverPort)
        camView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        camView.frame = view.bounds
        view.addSubview(camView)

        if let url = URL(string: "http://\(serverHost):\(serverPort)/ipad?native=1") {
            webView.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10))
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "nativeCam",
              let dict = message.body as? [String: Any],
              let cmd = dict["cmd"] as? String else { return }

        DispatchQueue.main.async {
            if cmd == "openGrid" {
                self.camView.openGrid(single: dict["single"] as? String)
            } else if cmd == "close" {
                self.camView.close()
            } else if cmd == "alert", let list = dict["alerts"] as? [[String: Any]] {
                let sec = (dict["duration"] as? Double) ?? 18
                self.camView.showAlerts(list, durationSec: sec)
            }
        }
    }
}
