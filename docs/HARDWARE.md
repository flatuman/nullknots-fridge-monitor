# Hardware: bill of materials, pin map and wiring

## What to buy (bill of materials)

Prices are rough 2026 retail ranges in euros, without shipping, and will vary by seller. No store URLs are included on purpose — shop around and prefer reputable parts.

| Item | Qty | Typical use | Estimate |
| --- | ---: | --- | --- |
| ESP32-WROOM-32D DevKitC (or equivalent 4 MB flash DevKit) | 1 | Brain of the system | €8–15 |
| Waterproof DS18B20 probe (1-Wire, 3-wire lead) | 1 per fridge (up to 10) | Temperature | €2–5 each |
| 4.7 kΩ resistor (¼ W is fine) | 1 per probe | Pull-up from each DQ line to 3.3 V | a few cents; a pack €1–3 |
| ZMPT101B AC voltage module | 1 (optional but needed for the mains card) | Isolated mains voltage + frequency | €3–8 |
| PZEM-004T v3 (optional) | 0–1 | Future energy/current work; not required by this firmware | €8–15 |
| DC UPS / mini UPS that can power the ESP32 **and** the Wi-Fi router during an outage | 1 | So alerts can still leave the building when mains fails | €30–80 |
| Breadboard and/or screw-terminal breakout | 1 | Prototyping and tidy wiring | €3–10 |
| Dupont jumper wires, ferrules, or JST/XH connectors | as needed | Probe and module connections | €3–8 |
| USB cable (data-capable) for flashing | 1 | First flash and serial console | €2–5 |
| Insulated mains cable, fuse, and an enclosure | 1 | Safe, permanent install of the ZMPT101B | varies |

A 3.3 V rail from the DevKit is enough for the DS18B20 probes. Do not power the probes from 5 V unless the specific probe is rated for it and you still level-shift the data line to 3.3 V.

## Safety warnings (mains)

**Mains voltage can kill.** The ZMPT101B (and any PZEM-004T) connect to live AC.

- If you are not trained to work on live electrical installations, have a qualified electrician wire the mains side.
- Isolate the circuit, verify absence of voltage, and use a fused feed. Keep mains wiring in a proper insulated enclosure, away from the low-voltage breadboard.
- The ESP32 side of a genuine ZMPT101B is isolated; still treat every screw terminal as live until proven otherwise.
- Never probe mains with an ordinary breadboard jumper. Keep earth, insulation and strain relief in place.
- Enable the AC monitor in the app only after the module is wired and you have checked the reading against a meter. A floating GPIO34 will report a nonsense voltage.
- Alerts during an outage only leave the site if the ESP32 **and** the router have battery backup.

## Pin map

ESP32-WROOM-32D (DevKitC-style). Pins were chosen to avoid strapping pins (0, 2, 5, 12, 15) for inputs, flash pins (6–11), input-only pins (34–39) for outputs, and UART0 (1, 3).

| Function | GPIO | Notes |
| --- | ---: | --- |
| DS18B20 channel 1 | 4 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 2 | 13 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 3 | 16 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 4 | 17 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 5 | 18 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 6 | 19 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 7 | 21 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 8 | 22 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 9 | 23 | 4.7 kΩ pull-up to 3.3 V |
| DS18B20 channel 10 | 27 | 4.7 kΩ pull-up to 3.3 V |
| ZMPT101B analogue out | 34 | ADC1 only (Wi-Fi compatible). Input-only pin. |
| Optional UPS battery divider | 35 | ADC1, input-only. Disabled by default (`UPS_BATT_ENABLED`). |
| On-board status LED | 2 | Output after boot; solid = Wi-Fi + NTP up. |
| BOOT / SoftAP trigger | 0 | Hold ~5 s to open the portal. |
| USB serial (flash / console) | 1 / 3 | UART0, 115200 8N1. Do not reuse. |

Defined in `include/config.h` as `CHANNEL_PINS`, `PIN_AC_SENSE`, `PIN_UPS_BATT`, `PIN_STATUS_LED`, `BOOT_BUTTON_PIN`.

## Wiring

Each DS18B20 is its own 1-Wire bus (one probe per GPIO) so channel *n* is always the same physical fridge.

```
                    3.3 V
                      |
                     [4.7 kΩ]
                      |
   DS18B20  -------- DQ ---- GPIO (4, 13, 16, 17, 18, 19, 21, 22, 23 or 27)
   (waterproof) ---- VDD --- 3.3 V
                ---- GND --- GND
```

Repeat that for every channel you use. Unused channels can be left unconnected; in real mode the Worker will show them as disconnected if they are assigned to a fridge.

```
   Mains L o----[fuse]---- ZMPT101B L
   Mains N o-------------- ZMPT101B N
                           ZMPT101B VCC ---- 3.3 V (or 5 V if the module requires it; level stays 0–3.3 V out)
                           ZMPT101B GND ---- GND
                           ZMPT101B OUT ---- GPIO34 (ADC1)
```

```mermaid
flowchart LR
  subgraph probes [DS18B20 probes]
    P1[Channel 1 GPIO4]
    P2[Channel 2 GPIO13]
    Pn[... up to GPIO27]
  end
  subgraph mains [Optional AC]
    Z[ZMPT101B] --> GPIO34
  end
  subgraph board [ESP32-WROOM-32D]
    P1 --> ESP[ESP32]
    P2 --> ESP
    Pn --> ESP
    GPIO34 --> ESP
    ESP -->|USB UART0| PC[Computer for first flash]
    ESP -->|HTTPS HMAC| W[Cloudflare Worker]
  end
```

Calibrate the ZMPT101B trimmer and, if needed, `AC_CAL_V_PER_MV` in `include/config.h` against a true-RMS meter at the same outlet.

