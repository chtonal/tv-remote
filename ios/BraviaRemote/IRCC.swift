import Foundation

/// Resmî Sony IRCC base64 kodları — lib/bravia.js:21-79 ile birebir aynı.
/// Kaynak: https://pro-bravia.sony.net/remote-display-control/
enum IRCC {
    static let table: [String: String] = [
        "power": "AAAAAQAAAAEAAAAVAw==",
        "powerOff": "AAAAAQAAAAEAAAAvAw==",
        "home": "AAAAAQAAAAEAAABgAw==",
        "options": "AAAAAgAAAJcAAAA2Aw==",
        "back": "AAAAAgAAAJcAAAAjAw==",
        "up": "AAAAAQAAAAEAAAB0Aw==",
        "down": "AAAAAQAAAAEAAAB1Aw==",
        "left": "AAAAAQAAAAEAAAA0Aw==",
        "right": "AAAAAQAAAAEAAAAzAw==",
        "ok": "AAAAAQAAAAEAAABlAw==",
        "red": "AAAAAgAAAJcAAAAlAw==",
        "green": "AAAAAgAAAJcAAAAmAw==",
        "yellow": "AAAAAgAAAJcAAAAnAw==",
        "blue": "AAAAAgAAAJcAAAAkAw==",
        "num1": "AAAAAQAAAAEAAAAAAw==",
        "num2": "AAAAAQAAAAEAAAABAw==",
        "num3": "AAAAAQAAAAEAAAACAw==",
        "num4": "AAAAAQAAAAEAAAADAw==",
        "num5": "AAAAAQAAAAEAAAAEAw==",
        "num6": "AAAAAQAAAAEAAAAFAw==",
        "num7": "AAAAAQAAAAEAAAAGAw==",
        "num8": "AAAAAQAAAAEAAAAHAw==",
        "num9": "AAAAAQAAAAEAAAAIAw==",
        "num0": "AAAAAQAAAAEAAAAJAw==",
        "volup": "AAAAAQAAAAEAAAASAw==",
        "voldown": "AAAAAQAAAAEAAAATAw==",
        "mute": "AAAAAQAAAAEAAAAUAw==",
        "chup": "AAAAAQAAAAEAAAAQAw==",
        "chdown": "AAAAAQAAAAEAAAARAw==",
        "display": "AAAAAQAAAAEAAAA6Aw==",
        "input": "AAAAAQAAAAEAAAAlAw==",
        "audio": "AAAAAQAAAAEAAAAXAw==",
        "subtitle": "AAAAAgAAAJcAAAAoAw==",
        "dot": "AAAAAgAAAJcAAAAdAw==",
        "picoff": "AAAAAQAAAAEAAAA+Aw==",
        "wide": "AAAAAgAAAKQAAAA9Aw==",
        "jump": "AAAAAQAAAAEAAAA7Aw==",
        "syncmenu": "AAAAAgAAABoAAABYAw==",
        "forward": "AAAAAgAAAJcAAAAcAw==",
        "play": "AAAAAgAAAJcAAAAaAw==",
        "rewind": "AAAAAgAAAJcAAAAbAw==",
        "prev": "AAAAAgAAAJcAAAA8Aw==",
        "stop": "AAAAAgAAAJcAAAAYAw==",
        "next": "AAAAAgAAAJcAAAA9Aw==",
        "pause": "AAAAAgAAAJcAAAAZAw==",
        "flashplus": "AAAAAgAAAJcAAAB4Aw==",
        "flashminus": "AAAAAgAAAJcAAAB5Aw==",
        "video2": "AAAAAQAAAAEAAABBAw==",
        "picturemode": "AAAAAQAAAAEAAABkAw==",
        "demo": "AAAAAgAAAHcAAAB7Aw==",
        "hdmi1": "AAAAAgAAABoAAABaAw==",
        "hdmi2": "AAAAAgAAABoAAABbAw==",
        "hdmi3": "AAAAAgAAABoAAABcAw==",
        "hdmi4": "AAAAAgAAABoAAABdAw==",
        "actionmenu": "AAAAAgAAAMQAAABLAw==",
        "help": "AAAAAgAAAMQAAABNAw==",
        "androidmenu": "AAAAAgAAAMQAAABPAw==",
    ]

    static func code(for name: String) -> String? { table[name] }
    static var allNames: [String] { table.keys.sorted() }
}

/// Simple IP control "setIrccCode" parametre değerleri — lib/bravia.js:82-92 portu.
/// 16 baytlık parametre alanının SON baytına yazılır.
enum SimpleIR {
    static let table: [String: Int] = [
        "display": 5,
        "home": 6,
        "options": 7,
        "back": 8,
        "up": 9,
        "down": 10,
        "right": 11,
        "left": 12,
        "ok": 13,
        "red": 14,
        "green": 15,
        "yellow": 16,
        "blue": 17,
        "num1": 18,
        "num2": 19,
        "num3": 20,
        "num4": 21,
        "num5": 22,
        "num6": 23,
        "num7": 24,
        "num8": 25,
        "num9": 26,
        "num0": 27,
        "volup": 30,
        "voldown": 31,
        "mute": 32,
        "chup": 33,
        "chdown": 34,
        "subtitle": 35,
        "dot": 38,
        "picoff": 50,
        "wide": 61,
        "jump": 62,
        "syncmenu": 76,
        "forward": 77,
        "play": 78,
        "rewind": 79,
        "prev": 80,
        "stop": 81,
        "next": 82,
        "pause": 84,
        "flashplus": 86,
        "flashminus": 87,
        "power": 98,
        "audio": 99,
        "input": 101,
        "sleep": 104,
        "sleeptimer": 105,
        "video2": 108,
        "picturemode": 110,
        "demo": 121,
        "hdmi1": 124,
        "hdmi2": 125,
        "hdmi3": 126,
        "hdmi4": 127,
        "actionmenu": 129,
        "help": 130,
    ]

    static func value(for name: String) -> Int? { table[name] }
}

/// Simple IP control giriş tipleri — lib/bravia.js:94 (INPUT_TYPES) portu.
enum SimpleInputType {
    static let hdmi = 1
    static let composite = 3
    static let component = 4
    static let widi = 5

    static func code(for name: String) -> Int? {
        switch name.lowercased() {
        case "hdmi": return hdmi
        case "composite", "av": return composite
        case "component": return component
        case "widi", "mirroring": return widi
        default: return nil
        }
    }
}