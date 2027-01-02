import Foundation
import Network
import UniformTypeIdentifiers

// AVPlayer の Range 要求だけを端末内で受ける。ホストの認証情報は JS 側に留める。
final class RelayMediaServer {
  typealias Request = (String, String, Int, Int) -> Void
  private let queue = DispatchQueue(label: "jp.kinocode.relay-media")
  private var listener: NWListener?
  private var waiting: [(Int) -> Void] = []
  private var startGeneration = 0
  private var connections: [ObjectIdentifier: NWConnection] = [:]
  private var readingHeaders = Set<ObjectIdentifier>()
  private var pending: [String: (Data, Int) -> Void] = [:]
  private var activeReads: [ObjectIdentifier: String] = [:]
  private var cancelRead: ((String) -> Void)?
  private var request: Request?

  func start(request: @escaping Request, cancel: @escaping (String) -> Void, ready: @escaping (Int) -> Void) {
    queue.async {
      self.request = request
      self.cancelRead = cancel
      if let listener = self.listener, listener.state == .ready, let port = listener.port {
        return ready(Int(port.rawValue))
      }
      if self.waiting.isEmpty {
        self.startGeneration += 1
        let generation = self.startGeneration
        self.queue.asyncAfter(deadline: .now() + 5) { [weak self] in
          if let self, self.startGeneration == generation, !self.waiting.isEmpty {
            self.finishStart(0)
          }
        }
      }
      self.waiting.append(ready)
      if self.listener != nil { return }
      let parameters = NWParameters.tcp
      parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
      guard let server = try? NWListener(using: parameters) else { return self.finishStart(0) }
      self.listener = server
      server.stateUpdateHandler = { [weak self, weak server] state in
        guard let self, let server, self.listener === server else { return }
        switch state {
        case .ready: self.finishStart(Int(server.port?.rawValue ?? 0))
        case .failed, .cancelled: self.finishStart(0)
        default: break
        }
      }
      server.newConnectionHandler = { [weak self] connection in
        guard let self, self.connections.count < 12 else { return connection.cancel() }
        let key = ObjectIdentifier(connection)
        self.connections[key] = connection
        self.readingHeaders.insert(key)
        connection.stateUpdateHandler = { [weak self] state in
          switch state {
          case .failed, .cancelled: self?.release(key)
          default: break
          }
        }
        connection.start(queue: self.queue)
        self.receive(connection, Data())
        self.queue.asyncAfter(deadline: .now() + 10) { [weak self, weak connection] in
          if let connection, self?.readingHeaders.contains(key) == true { connection.cancel() }
        }
      }
      server.start(queue: self.queue)
    }
  }

  private func release(_ key: ObjectIdentifier) {
    readingHeaders.remove(key)
    connections.removeValue(forKey: key)
    if let id = activeReads.removeValue(forKey: key), pending.removeValue(forKey: id) != nil {
      cancelRead?(id)
    }
  }

  private func finishStart(_ port: Int) {
    if port == 0 { listener?.cancel(); listener = nil }
    let callbacks = waiting
    waiting.removeAll()
    callbacks.forEach { $0(port) }
  }

  func stop() {
    queue.async {
      self.finishStart(0)
      self.connections.values.forEach { $0.cancel() }
      for id in self.pending.keys { self.cancelRead?(id) }
      self.activeReads.removeAll()
      self.cancelRead = nil
      self.connections.removeAll()
      self.readingHeaders.removeAll()
      self.pending.removeAll()
      self.request = nil
    }
  }

  func complete(_ id: String, bytes: Data, total: Int) {
    queue.async { self.pending.removeValue(forKey: id)?(bytes, total) }
  }

  private func receive(_ connection: NWConnection, _ previous: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] part, _, done, error in
      guard let self, let part, error == nil, previous.count + part.count <= 16384 else {
        return connection.cancel()
      }
      let data = previous + part
      let header = String(decoding: data, as: UTF8.self)
      guard header.contains("\r\n\r\n") else {
        if done { return connection.cancel() }
        return self.receive(connection, data)
      }
      self.readingHeaders.remove(ObjectIdentifier(connection))
      let lines = header.components(separatedBy: "\r\n")
      let fields = lines[0].split(separator: " ")
      guard fields.count == 3, fields[0] == "GET" || fields[0] == "HEAD" else { return connection.cancel() }
      let path = fields[1].split(separator: "/")
      guard path.count >= 2, UUID(uuidString: String(path[0])) != nil else { return connection.cancel() }
      let ext = (String(path.last!) as NSString).pathExtension
      let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? ""
      let type = mime.hasPrefix("audio/") || mime.hasPrefix("video/") ? mime : "application/octet-stream"
      let range = lines.first { $0.lowercased().hasPrefix("range:") }
      var start = 0
      var end = Int.max
      if let range {
        let value = range.dropFirst(6).trimmingCharacters(in: .whitespaces)
        let bounds = value.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        guard value.hasPrefix("bytes="), bounds.count == 2, let offset = Int(bounds[0]), offset >= 0,
              offset < 9_007_199_254_740_991 else { return connection.cancel() }
        start = offset
        if !bounds[1].isEmpty {
          guard let last = Int(bounds[1]), last >= start else { return connection.cancel() }
          end = last
        }
      }
      let token = String(path[0])
      let head = fields[0] == "HEAD"
      // 1 接続 1 要求。シークで AVPlayer が切断したら応答待ちの取得も止める。
      if !done {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { [weak self] _, _, _, _ in
          self?.release(ObjectIdentifier(connection))
          connection.cancel()
        }
      }
      self.read(connection, token, start, head ? start : end, initial: true) { bytes, total in
        let last = min(end, total - 1)
        let partial = range != nil
        var response = partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n"
        response += "Accept-Ranges: bytes\r\nContent-Type: \(type)\r\nContent-Length: \(last - start + 1)\r\n"
        if partial { response += "Content-Range: bytes \(start)-\(last)/\(total)\r\n" }
        response += "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n"
        self.send(connection, token, start + bytes.count, head ? -1 : last, total,
                  Data(response.utf8) + (head ? Data() : bytes))
      }
    }
  }

  private func read(_ connection: NWConnection, _ token: String, _ offset: Int, _ last: Int,
                    initial: Bool = false, _ reply: @escaping (Data, Int) -> Void) {
    let id = UUID().uuidString
    let key = ObjectIdentifier(connection)
    guard connections[key] != nil else { return }
    activeReads[key] = id
    let size = min(initial ? 524287 : 1048575, last - offset) + 1
    pending[id] = { bytes, total in
      self.activeReads.removeValue(forKey: key)
      if initial && bytes.isEmpty && total >= 0 && offset >= total {
        let response = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */\(total)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        return connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
      }
      guard total > offset, bytes.count == min(size, total - offset) else { return connection.cancel() }
      reply(bytes, total)
    }
    request?(id, token, offset, size)
    queue.asyncAfter(deadline: .now() + 30) { [weak self, weak connection] in
      if self?.activeReads[key] == id {
        self?.release(key)
        connection?.cancel()
      }
    }
  }

  private func send(_ connection: NWConnection, _ token: String, _ next: Int, _ last: Int,
                    _ total: Int, _ data: Data) {
    connection.send(content: data, completion: .contentProcessed { [weak self] error in
      guard let self, error == nil, next <= last else { return connection.cancel() }
      self.read(connection, token, next, last) { bytes, length in
        guard length == total else { return connection.cancel() }
        self.send(connection, token, next + bytes.count, last, total, bytes)
      }
    })
  }
}
