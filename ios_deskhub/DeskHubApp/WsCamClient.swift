import Foundation
import UIKit

final class WsCamClient: NSObject {
    private let host: String
    private let port: Int
    private var session: URLSession!
    private var task: URLSessionStreamTask?
    private var connected = false
    private var handshakeDone = false
    private var rxBuf = Data()
    private var currentSubs: [String] = []
    private var currentQuality = "grid"
    private let lock = NSLock()
    private let decodeQueue = DispatchQueue(label: "deskhub.cam.decode", qos: .userInteractive)

    var onFrame: ((_ camName: String, _ image: UIImage) -> Void)?

    init(host: String, port: Int) {
        self.host = host
        self.port = port
        super.init()
        let cfg = URLSessionConfiguration.default
        cfg.waitsForConnectivity = false
        self.session = URLSession(configuration: cfg)
    }

    func subscribe(cams: [String], quality: String) {
        lock.lock()
        currentSubs = cams
        currentQuality = quality
        let isReady = connected && handshakeDone
        lock.unlock()

        if !connected {
            connect()
        } else if isReady {
            sendSub()
        }
    }

    func stop() {
        lock.lock()
        currentSubs = []
        let isReady = connected && handshakeDone
        lock.unlock()
        if isReady { sendSub() }
    }

    private func connect() {
        lock.lock()
        if connected { lock.unlock(); return }
        connected = true
        handshakeDone = false
        rxBuf.removeAll(keepingCapacity: true)
        lock.unlock()

        let t = session.streamTask(withHostName: host, port: port)
        self.task = t
        t.resume()

        var keyBytes = [UInt8](repeating: 0, count: 16)
        _ = SecRandomCopyBytes(kSecRandomDefault, 16, &keyBytes)
        let wsKey = Data(keyBytes).base64EncodedString()
        let req = "GET /cam/ws HTTP/1.1\r\nHost: \(host):\(port)\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: \(wsKey)\r\nSec-WebSocket-Version: 13\r\n\r\n"
        t.write(req.data(using: .utf8)!, timeout: 5) { [weak self] err in
            guard let self = self else { return }
            if err != nil {
                self.reconnectLater()
                return
            }
            self.readLoop()
        }
    }

    private func sendSub() {
        lock.lock()
        let payloadObj: [String: Any] = ["sub": currentSubs, "quality": currentQuality]
        lock.unlock()
        guard let jsonData = try? JSONSerialization.data(withJSONObject: payloadObj),
              let frame = encodeTextFrame(jsonData) else { return }
        task?.write(frame, timeout: 5) { [weak self] err in
            if err != nil { self?.reconnectLater() }
        }
    }

    private func encodeTextFrame(_ payload: Data) -> Data? {
        var out = Data()
        out.append(0x81)
        let len = payload.count
        if len <= 125 {
            out.append(0x80 | UInt8(len))
        } else if len <= 65535 {
            out.append(0x80 | 126)
            var be = UInt16(len).bigEndian
            out.append(Data(bytes: &be, count: 2))
        } else {
            return nil
        }
        var mask = [UInt8](repeating: 0, count: 4)
        _ = SecRandomCopyBytes(kSecRandomDefault, 4, &mask)
        out.append(contentsOf: mask)
        for (i, b) in payload.enumerated() {
            out.append(b ^ mask[i & 3])
        }
        return out
    }

    private func readLoop() {
        task?.readData(ofMinLength: 1, maxLength: 65536, timeout: 30) { [weak self] data, eof, err in
            guard let self = self else { return }
            if err != nil || eof || data == nil {
                self.reconnectLater()
                return
            }
            self.rxBuf.append(data!)
            self.processBuffer()
            self.readLoop()
        }
    }

    private func processBuffer() {
        if !handshakeDone {
            if let range = rxBuf.range(of: Data("\r\n\r\n".utf8)) {
                rxBuf.removeSubrange(0..<range.upperBound)
                handshakeDone = true
                sendSub()
            } else {
                return
            }
        }

        while rxBuf.count >= 2 {
            let b0 = rxBuf[rxBuf.startIndex]
            let b1 = rxBuf[rxBuf.index(rxBuf.startIndex, offsetBy: 1)]
            let opcode = b0 & 0x0F
            var plen = Int(b1 & 0x7F)
            var hdrLen = 2
            if plen == 126 {
                if rxBuf.count < 4 { return }
                let hi = Int(rxBuf[rxBuf.index(rxBuf.startIndex, offsetBy: 2)])
                let lo = Int(rxBuf[rxBuf.index(rxBuf.startIndex, offsetBy: 3)])
                plen = (hi << 8) | lo
                hdrLen = 4
            } else if plen == 127 {
                if rxBuf.count < 10 { return }
                plen = 0
                for i in 2..<10 {
                    plen = (plen << 8) | Int(rxBuf[rxBuf.index(rxBuf.startIndex, offsetBy: i)])
                }
                hdrLen = 10
            }
            if rxBuf.count < hdrLen + plen { return }
            let start = rxBuf.index(rxBuf.startIndex, offsetBy: hdrLen)
            let end = rxBuf.index(start, offsetBy: plen)
            let payload = rxBuf.subdata(in: start..<end)
            rxBuf.removeSubrange(0..<end)

            if opcode == 0x8 {
                reconnectLater()
                return
            } else if opcode == 0x9 {
                var pong = Data([0x8A, 0x80, 0, 0, 0, 0])
                task?.write(pong, timeout: 5) { _ in }
            } else if opcode == 0x2, payload.count > 3 {
                let nLen = Int(payload[0])
                if 1 + nLen < payload.count {
                    let nameData = payload.subdata(in: 1..<(1 + nLen))
                    let jpgData = payload.subdata(in: (1 + nLen)..<payload.count)
                    if let camName = String(data: nameData, encoding: .utf8) {
                        decodeQueue.async { [weak self] in
                            if let img = UIImage(data: jpgData) {
                                DispatchQueue.main.async {
                                    self?.onFrame?(camName, img)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func reconnectLater() {
        lock.lock()
        let hadSubs = !currentSubs.isEmpty
        connected = false
        handshakeDone = false
        task?.cancel()
        task = nil
        lock.unlock()
        if hadSubs {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                self?.connect()
            }
        }
    }
}
