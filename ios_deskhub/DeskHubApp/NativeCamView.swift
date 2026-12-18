import UIKit

final class NativeCamTile: UIView {
    let camSrc: String
    let imageView = UIImageView()
    let titlePill = UILabel()
    let badgePill = UILabel()
    var hasLayout = false
    var layoutRect = CGRect.zero
    var onTap: (() -> Void)?

    init(camSrc: String, title: String, fit: String) {
        self.camSrc = camSrc
        super.init(frame: .zero)
        backgroundColor = UIColor(white: 0.05, alpha: 1)
        layer.borderColor = UIColor(white: 1, alpha: 0.14).cgColor
        layer.borderWidth = 1
        layer.cornerRadius = 10
        clipsToBounds = true

        imageView.contentMode = Self.modeForFit(fit)
        imageView.clipsToBounds = true
        imageView.backgroundColor = .black
        addSubview(imageView)

        titlePill.text = "  \(title)  "
        titlePill.font = .boldSystemFont(ofSize: 12)
        titlePill.textColor = .white
        titlePill.backgroundColor = UIColor(white: 0, alpha: 0.65)
        titlePill.layer.cornerRadius = 8
        titlePill.clipsToBounds = true
        addSubview(titlePill)

        badgePill.text = "  LIVE  "
        badgePill.font = .boldSystemFont(ofSize: 11)
        badgePill.textColor = UIColor(red: 52/255, green: 211/255, blue: 153/255, alpha: 1)
        badgePill.backgroundColor = UIColor(white: 0, alpha: 0.65)
        badgePill.layer.cornerRadius = 8
        badgePill.clipsToBounds = true
        addSubview(badgePill)

        let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
        addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) { fatalError() }

    @objc private func handleTap() { onTap?() }

    static func modeForFit(_ fit: String) -> UIView.ContentMode {
        if fit == "fill" { return .scaleToFill }
        if fit == "cover" { return .scaleAspectFill }
        return .scaleAspectFit
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        imageView.frame = bounds
        titlePill.sizeToFit()
        titlePill.frame = CGRect(x: 8, y: 8, width: titlePill.bounds.width, height: 22)
        badgePill.sizeToFit()
        badgePill.frame = CGRect(x: bounds.width - badgePill.bounds.width - 8, y: bounds.height - 28, width: badgePill.bounds.width, height: 20)
    }
}

final class NativeCamView: UIView {
    private let ws: WsCamClient
    private let host: String
    private let port: Int
    private let topBar = UIView()
    private let headingLabel = UILabel()
    private let backBtn = UIButton(type: .system)
    private let closeBtn = UIButton(type: .system)
    private let contentArea = UIView()

    private var tiles: [NativeCamTile] = []
    private var singleCam: String? = nil
    private var isAlertMode = false
    private var alertTimer: Timer?
    private var customLayoutEnabled = true
    private var gridCols = 3
    private var fitMode = "fill"

    var onClosed: (() -> Void)?

    init(host: String, port: Int) {
        self.host = host
        self.port = port
        self.ws = WsCamClient(host: host, port: port)
        super.init(frame: .zero)
        backgroundColor = UIColor(red: 6/255, green: 8/255, blue: 12/255, alpha: 1)
        isHidden = true

        topBar.backgroundColor = UIColor(red: 14/255, green: 16/255, blue: 22/255, alpha: 1)
        addSubview(topBar)

        headingLabel.text = "Cameras"
        headingLabel.textColor = .white
        headingLabel.font = .boldSystemFont(ofSize: 17)
        topBar.addSubview(headingLabel)

        styleBtn(backBtn, title: "All Cameras", bg: UIColor(red: 37/255, green: 99/255, blue: 235/255, alpha: 1))
        backBtn.isHidden = true
        backBtn.addTarget(self, action: #selector(tapBack), for: .touchUpInside)
        topBar.addSubview(backBtn)

        styleBtn(closeBtn, title: "Close", bg: UIColor(white: 1, alpha: 0.14))
        closeBtn.addTarget(self, action: #selector(tapClose), for: .touchUpInside)
        topBar.addSubview(closeBtn)

        addSubview(contentArea)

        ws.onFrame = { [weak self] camName, img in
            guard let self = self, !self.isHidden else { return }
            for t in self.tiles where t.camSrc == camName {
                t.imageView.image = img
                if self.isAlertMode {
                    t.badgePill.text = "  LIVE  "
                    t.badgePill.textColor = UIColor(red: 52/255, green: 211/255, blue: 153/255, alpha: 1)
                    t.setNeedsLayout()
                }
            }
        }
    }

    required init?(coder: NSCoder) { fatalError() }

    private func styleBtn(_ b: UIButton, title: String, bg: UIColor) {
        b.setTitle(title, for: .normal)
        b.setTitleColor(.white, for: .normal)
        b.titleLabel?.font = .boldSystemFont(ofSize: 13)
        b.backgroundColor = bg
        b.layer.cornerRadius = 10
        b.contentEdgeInsets = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)
    }

    func openGrid(single: String? = nil) {
        isAlertMode = false
        alertTimer?.invalidate()
        singleCam = single
        isHidden = false
        fetchLayoutAndBuild()
    }

    func showAlerts(_ alerts: [[String: Any]], durationSec: Double) {
        isAlertMode = true
        singleCam = nil
        isHidden = false
        clearTiles()
        headingLabel.text = alerts.count > 1 ? "DUAL MOTION ALERT" : ((alerts.first?["title"] as? String) ?? "MOTION ALERT")
        headingLabel.textColor = UIColor(red: 248/255, green: 113/255, blue: 113/255, alpha: 1)
        backBtn.isHidden = true

        var subs: [String] = []
        for al in alerts.prefix(2) {
            let cam = (al["cam"] as? String) ?? ""
            guard !cam.isEmpty else { continue }
            let t = NativeCamTile(camSrc: cam, title: cam, fit: "contain")
            t.badgePill.text = "  INSTANT REPLAY  "
            t.badgePill.textColor = UIColor(red: 251/255, green: 191/255, blue: 36/255, alpha: 1)
            if let snap = al["snap"] as? String,
               let comma = snap.range(of: "base64,"),
               let data = Data(base64Encoded: String(snap[comma.upperBound...])) {
                t.imageView.image = UIImage(data: data)
            }
            contentArea.addSubview(t)
            tiles.append(t)
            subs.append(cam)
        }
        setNeedsLayout()
        layoutIfNeeded()
        ws.subscribe(cams: subs, quality: "high")

        alertTimer?.invalidate()
        alertTimer = Timer.scheduledTimer(withTimeInterval: max(5, durationSec), repeats: false) { [weak self] _ in
            self?.close()
        }
    }

    func close() {
        alertTimer?.invalidate()
        isHidden = true
        isAlertMode = false
        singleCam = nil
        clearTiles()
        ws.stop()
        onClosed?()
    }

    @objc private func tapBack() {
        singleCam = nil
        fetchLayoutAndBuild()
    }

    @objc private func tapClose() {
        close()
    }

    private func clearTiles() {
        for t in tiles { t.removeFromSuperview() }
        tiles.removeAll()
    }

    private func fetchLayoutAndBuild() {
        headingLabel.textColor = .white
        if let sc = singleCam, !sc.isEmpty {
            headingLabel.text = sc
            backBtn.isHidden = false
            clearTiles()
            let t = NativeCamTile(camSrc: sc, title: sc, fit: "contain")
            contentArea.addSubview(t)
            tiles.append(t)
            setNeedsLayout()
            layoutIfNeeded()
            ws.subscribe(cams: [sc], quality: "high")
            return
        }

        headingLabel.text = "Cameras"
        backBtn.isHidden = true
        guard let url = URL(string: "http://\(host):\(port)/cam/layout") else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let self = self,
                  let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            DispatchQueue.main.async {
                if self.isHidden || self.isAlertMode || self.singleCam != nil { return }
                self.buildGridFromLayout(obj)
            }
        }.resume()
    }

    private func buildGridFromLayout(_ obj: [String: Any]) {
        clearTiles()
        customLayoutEnabled = (obj["customLayoutEnabled"] as? Bool) ?? true
        gridCols = max(1, (obj["cols"] as? Int) ?? 3)
        fitMode = (obj["fit"] as? String) ?? "fill"

        var subs: [String] = []
        if let arr = obj["tiles"] as? [[String: Any]] {
            for td in arr {
                if (td["hidden"] as? Bool) == true { continue }
                let src = (td["src"] as? String) ?? ""
                guard !src.isEmpty else { continue }
                let name = (td["name"] as? String) ?? src
                let t = NativeCamTile(camSrc: src, title: name, fit: fitMode)
                if let lo = td["layout"] as? [String: Any],
                   let x = lo["x"] as? Double, let y = lo["y"] as? Double,
                   let w = lo["w"] as? Double, let h = lo["h"] as? Double {
                    t.hasLayout = true
                    t.layoutRect = CGRect(x: x, y: y, width: w, height: h)
                }
                t.onTap = { [weak self] in
                    self?.singleCam = src
                    self?.fetchLayoutAndBuild()
                }
                contentArea.addSubview(t)
                tiles.append(t)
                subs.append(src)
            }
        }
        setNeedsLayout()
        layoutIfNeeded()
        ws.subscribe(cams: subs, quality: "grid")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        topBar.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 48)
        headingLabel.frame = CGRect(x: 16, y: 8, width: 260, height: 32)
        closeBtn.sizeToFit()
        closeBtn.frame = CGRect(x: bounds.width - closeBtn.bounds.width - 14, y: 8, width: closeBtn.bounds.width, height: 32)
        backBtn.sizeToFit()
        backBtn.frame = CGRect(x: closeBtn.frame.minX - backBtn.bounds.width - 10, y: 8, width: backBtn.bounds.width, height: 32)

        contentArea.frame = CGRect(x: 6, y: 52, width: bounds.width - 12, height: bounds.height - 58)
        let n = tiles.count
        guard n > 0 else { return }
        let cw = contentArea.bounds.width
        let ch = contentArea.bounds.height

        if isAlertMode || n == 1 {
            let gap: CGFloat = 6
            let tw = (cw - gap * CGFloat(n - 1)) / CGFloat(n)
            for (i, t) in tiles.enumerated() {
                t.frame = CGRect(x: CGFloat(i) * (tw + gap), y: 0, width: tw, height: ch)
            }
            return
        }

        if customLayoutEnabled, tiles.first?.hasLayout == true {
            let gap: CGFloat = 4
            for t in tiles {
                let r = t.layoutRect
                t.frame = CGRect(
                    x: (r.origin.x / 100.0) * cw + gap / 2,
                    y: (r.origin.y / 100.0) * ch + gap / 2,
                    width: (r.width / 100.0) * cw - gap,
                    height: (r.height / 100.0) * ch - gap
                )
            }
            return
        }

        let cols = max(1, gridCols)
        let rows = Int(ceil(Double(n) / Double(cols)))
        let gap: CGFloat = 6
        let tw = (cw - gap * CGFloat(cols - 1)) / CGFloat(cols)
        let th = (ch - gap * CGFloat(rows - 1)) / CGFloat(rows)
        for (i, t) in tiles.enumerated() {
            let r = i / cols
            let c = i % cols
            t.frame = CGRect(x: CGFloat(c) * (tw + gap), y: CGFloat(r) * (th + gap), width: tw, height: th)
        }
    }
}
