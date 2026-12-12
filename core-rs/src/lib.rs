//! r1cebank/elf-mn1-sdk（MIT）をブラウザの JS から呼ぶための薄いラッパー。
//!
//! wasm-bindgen は使わない。数値だけの関数と、共有バッファ 1 つ（[`buffer`]）でやりとりする。
//! JS 側の相手は `src/core.js`。
//!
//! SDK の `Link`・`TrackingSession`・`Stabilizer`・`LivePanel` は `Instant` を使い、wasm32-unknown-unknown では
//! `Instant::now()` が panic する。そこで送受信の流れは JS（`src/serial.js`）に置き、平滑化と先読みは時刻を
//! 秒で受け取る形に書き直した（[`Stabilizer`]・[`Motion`]）。SDK と同じ動きになることは `tests/sdk.rs` で確かめる。

use elf_mn1_sdk::{
    Calibration, PanelPose, calibrated_pose,
    display::{LEFT, PORTRAIT, StereoFrame, StereoSettings},
    protocol::{Decoder, EyePose, Frame, Notification},
};
use std::{cell::RefCell, io};

/// 共有バッファの大きさ。1 行ぶんの RGBA（1080 画素）が 3 本入る
pub const BUFFER_SIZE: usize = 16 * 1024;
const ROW: usize = PORTRAIT[0] as usize * 4;

/// 送ってよい要求の一覧（SDK の docs/protocol.md で実機の返事が確かめられているものだけ）。
/// JS からは番号でしか選べないので、これ以外のフレームは作れない。
pub fn command(code: u32, page: u32) -> Option<Vec<u8>> {
    let read = |item, payload: &[u8]| Frame::request(item, 0, payload);
    let frame = match code {
        0x03 => read(0x03, &[0xff]), // ファームウェア版数
        0x04 => read(0x04, &[0xff]), // 機種名
        0x09 => read(0x09, &[0xff]), // 温度
        0x30 => read(0x30, &[0xff]), // カメラの状態（読むと停止までの時間が延びる）
        0x40 => read(0x40, &[0xff]), // 映像入力の状態（読むだけ）
        0x3d if page < 5 => read(0x3d, &(page as u16 * 128).to_be_bytes()), // キャリブレーション
        0x20 => Frame::request(0x20, 1, &[0xff]), // カメラ開始
        0x2f => Frame::request(0x2f, 1, &[0xff]), // カメラ停止
        _ => return None,
    };
    frame.ok()
}

/// 温度の返事（3 バイト）を ℃ に直す。SDK の `Link::temperature` と同じ式
pub fn temperature_c(payload: &[u8]) -> Option<f32> {
    let &[_, high, low] = payload else { return None };
    Some(f32::from(i16::from_be_bytes([high, low]) >> 7) / 2.0)
}

/// SDK の `display::Stabilizer` を、時刻を秒（f64）で受け取る形にしたもの。式と定数は同じ
#[derive(Default)]
pub struct Stabilizer {
    previous: Option<(f64, PanelPose)>,
}

impl Stabilizer {
    /// 新しい両目の位置を 1 つ入れて、平滑化した位置を返す
    pub fn update(&mut self, mut pair: PanelPose, now: f64) -> PanelPose {
        if let Some((last, old)) = self.previous {
            let dt = now - last;
            // SDK は as_millis() <= 40（切り捨て）なので 41 ms 未満
            if dt > 0.0 && dt < 0.041 {
                let elapsed = dt as f32;
                for k in 0..3 {
                    let center = (pair.left_mm[k] + pair.right_mm[k]) * 0.5;
                    let delta = (old.left_mm[k] + old.right_mm[k]) * 0.5 - center;
                    let radius = if k == 2 { 1.4 } else { 0.75 };
                    let retained = (-elapsed / 0.019).exp() / (1. + (delta / radius).powi(4));
                    let smoothed = center + delta * retained;
                    let spread = pair.right_mm[k] - pair.left_mm[k];
                    let change = old.right_mm[k] - old.left_mm[k] - spread;
                    let baseline =
                        spread + change * (-elapsed / 0.045).exp() / (1. + (change / 5.).powi(4));
                    pair.left_mm[k] = smoothed - baseline * 0.5;
                    pair.right_mm[k] = smoothed + baseline * 0.5;
                }
            }
        }
        self.previous = Some((now, pair));
        pair
    }
}

/// SDK の `display/live.rs` の `Motion`（非公開）を、時刻を秒で受け取る形にしたもの。式と定数は同じ。
/// 直前の 3 間隔（60 Hz の 1 コマくらい）の横の速さから、少し先の位置のずれを見積もる
#[derive(Default)]
pub struct Motion {
    history: [Option<(f64, f32)>; 3],
    speed: f32,
    last: f64,
}

impl Motion {
    /// 補正後（平滑化の前）の両目の中点の x（mm）を入れる
    pub fn push(&mut self, now: f64, x: f32) {
        self.speed = 0.;
        if let Some((then, old)) = self.history[0] {
            let dt = (now - then) as f32;
            if (0.008..=0.028).contains(&dt) {
                let v = (x - old) / dt;
                if v.abs() <= 1100. {
                    self.speed = v.signum() * (v.abs() - 12.).max(0.);
                }
            }
        }
        self.history.rotate_left(1);
        self.history[2] = Some((now, x));
        self.last = now;
    }

    /// lead 秒先までの横のずれ（mm、±12 まで）。最後の位置が 20 ms より古ければ 0
    pub fn shift(&self, lead: f32, now: f64) -> f32 {
        if now - self.last > 0.02 {
            return 0.;
        }
        (self.speed * lead).clamp(-12., 12.)
    }
}

struct State {
    buffer: Box<[u8]>,
    decoders: [Decoder; 2],
    frame: Option<Frame>,
    calibration: Option<Calibration>,
    stabilizer: Stabilizer,
    motion: Motion,
    /// 平滑化の [前, 後]
    tracked: Option<[PanelPose; 2]>,
    view: Option<StereoFrame>,
}

impl State {
    fn new() -> Self {
        Self {
            buffer: vec![0; BUFFER_SIZE].into_boxed_slice(),
            decoders: Default::default(),
            frame: None,
            calibration: None,
            stabilizer: Stabilizer::default(),
            motion: Motion::default(),
            tracked: None,
            view: None,
        }
    }

    fn put(&mut self, bytes: &[u8]) -> i32 {
        let n = bytes.len().min(BUFFER_SIZE);
        self.buffer[..n].copy_from_slice(&bytes[..n]);
        n as i32
    }

    fn put_f32(&mut self, values: impl IntoIterator<Item = f32>) -> i32 {
        let mut n = 0;
        for (slot, v) in self.buffer.chunks_exact_mut(4).zip(values) {
            slot.copy_from_slice(&v.to_le_bytes());
            n += 1;
        }
        n
    }

    /// 失敗の説明をバッファに書き、長さを負にして返す
    fn fail(&mut self, error: impl std::fmt::Display) -> i32 {
        -self.put(error.to_string().as_bytes()).max(1)
    }
}

thread_local! { static STATE: RefCell<State> = RefCell::new(State::new()); }
fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    STATE.with(|s| f(&mut s.borrow_mut()))
}

/// 共有バッファの先頭。大きさは [`BUFFER_SIZE`]
#[unsafe(no_mangle)]
pub extern "C" fn buffer() -> *mut u8 {
    with(|s| s.buffer.as_mut_ptr())
}

/// 共有バッファの大きさ（バイト）
#[unsafe(no_mangle)]
pub extern "C" fn buffer_size() -> u32 {
    BUFFER_SIZE as u32
}

/// 要求のフレームをバッファに書き、長さを返す。許可していないものは 0
#[unsafe(no_mangle)]
pub extern "C" fn encode(code: u32, page: u32) -> i32 {
    with(|s| command(code, page).map_or(0, |bytes| s.put(&bytes)))
}

/// ポート（0 か 1）のデコーダを空にする
#[unsafe(no_mangle)]
pub extern "C" fn decoder_reset(port: u32) {
    with(|s| s.decoders[port as usize & 1] = Decoder::default());
}

/// バッファの先頭 len バイトを、ポートのデコーダに入れる
#[unsafe(no_mangle)]
pub extern "C" fn decoder_push(port: u32, len: u32) {
    with(|s| {
        let n = (len as usize).min(BUFFER_SIZE);
        s.decoders[port as usize & 1].push(&s.buffer[..n]);
    });
}

/// 次の完全なフレームを取り出す。[group, item, action, payload...] をバッファに書き、長さを返す。なければ 0
#[unsafe(no_mangle)]
pub extern "C" fn decoder_next(port: u32) -> i32 {
    with(|s| {
        let Some(frame) = s.decoders[port as usize & 1].next_frame() else {
            return 0;
        };
        let mut bytes = vec![frame.group, frame.item, frame.action];
        bytes.extend_from_slice(&frame.payload);
        s.frame = Some(frame);
        s.put(&bytes)
    })
}

/// バッファの先頭 len バイト（温度の返事の中身）を ℃ に直す。長さが違えば NaN
#[unsafe(no_mangle)]
pub extern "C" fn temperature(len: u32) -> f32 {
    with(|s| temperature_c(&s.buffer[..(len as usize).min(BUFFER_SIZE)]).unwrap_or(f32::NAN))
}

/// 直前に取り出したフレームを両目の位置として扱う。now は単調な時刻（秒）。
/// 1 回の受信に複数の記録が入っていたら、最後の 1 つに対してだけ呼ぶ（同時刻では平滑化が効かない）。
/// 0: 両目の記録ではない、1: 使える、2: 顔なし（座標が 0）、3: 幾何の検査で不正
#[unsafe(no_mangle)]
pub extern "C" fn track(now: f64) -> i32 {
    with(|s| {
        let Some(Notification::Eyes(raw)) = s.frame.as_ref().and_then(Notification::from_frame)
        else {
            return 0;
        };
        let EyePose { left, right, .. } = raw;
        if left == [0.0; 3] || right == [0.0; 3] {
            return 2;
        }
        match s.calibration.as_ref().and_then(|c| calibrated_pose(c, raw)) {
            Some(pose) => {
                s.motion.push(now, (pose.left_mm[0] + pose.right_mm[0]) * 0.5);
                s.tracked = Some([pose, s.stabilizer.update(pose, now)]);
                1
            }
            None => 3,
        }
    })
}

/// 追従の履歴を捨てる（つなぎ直したとき）
#[unsafe(no_mangle)]
pub extern "C" fn track_reset() {
    with(|s| {
        s.stabilizer = Stabilizer::default();
        s.motion = Motion::default();
        s.tracked = None;
    });
}

/// バッファの先頭 len バイト（640 バイト）をキャリブレーションとして読む。
/// 成功ならパネルの幅・高さ（mm、f32 × 2）を書いて 2、失敗なら説明を書いて長さを負で返す
#[unsafe(no_mangle)]
pub extern "C" fn set_calibration(len: u32) -> i32 {
    with(|s| {
        let parsed = Calibration::parse(&s.buffer[..(len as usize).min(BUFFER_SIZE)]).and_then(|c| {
            // 光学の値が使えるかも、正面 400 mm の視点でここで確かめておく
            StereoFrame::new(&c, PanelPose::centered(400.0, FIXED_IPD), c.full.reference_temperature)?;
            Ok(c)
        });
        match parsed {
            Ok(c) => {
                let size = c.panel_size;
                s.calibration = Some(c);
                s.put_f32(size)
            }
            Err(e) => {
                s.calibration = None;
                s.fail(e)
            }
        }
    })
}

/// 固定の視点での両目の間隔（mm）
const FIXED_IPD: f32 = 63.0;

/// 今の視点の左右のカメラと光学パラメータを作る。
///
/// - tracked が 0 なら、正面 distance mm の固定の視点。1 なら平滑化した位置、2 なら平滑化の前の位置
/// - now と lead は秒。lead だけ先の横の位置を見積もる（固定の視点では使わない）
/// - strength は左右のカメラの間隔の倍率（0〜1）、ipd は間隔（mm、NaN なら実測）、gain は漏れの補正（NaN なら既定）
///
/// バッファに f32 で 頭 xyz、左目 xyz、右目 xyz、左右の frustum（near=1 の l r b t）、uniform 24 個 を書く
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn view(
    tracked: u32,
    distance: f32,
    temperature: f32,
    now: f64,
    lead: f32,
    phase: f32,
    guard: f32,
    strength: f32,
    ipd: f32,
    gain: f32,
) -> i32 {
    let given = |v: f32| (!v.is_nan()).then_some(v);
    with(|s| {
        let pose = match (tracked, s.tracked) {
            (1 | 2, Some([raw, smooth])) => {
                let mut pose = if tracked == 1 { smooth } else { raw };
                let shift = s.motion.shift(lead, now);
                pose.left_mm[0] += shift;
                pose.right_mm[0] += shift;
                pose
            }
            _ => PanelPose::centered(distance, FIXED_IPD),
        };
        let result = match &s.calibration {
            None => Err(io::Error::other("キャリブレーションを読んでいない")),
            Some(c) => StereoFrame::new(c, pose, temperature).and_then(|frame| {
                StereoSettings {
                    depth: strength,
                    ipd_mm: given(ipd),
                    guard_cycles: guard,
                    phase_offset_cycles: phase,
                    leakage_gain: given(gain),
                }
                .apply(frame)
            }),
        };
        s.view = result.as_ref().ok().copied();
        match result {
            Ok(frame) => {
                let uniforms = frame.optics.uniforms();
                let head = uniforms[0][..3].to_vec();
                let eyes = frame.cameras.iter().flat_map(|c| c.eye_mm);
                let frusta = frame.cameras.iter().flat_map(|c| c.frustum(1.0));
                let lens = uniforms.iter().flatten().copied();
                let all: Vec<f32> = head.into_iter().chain(eyes).chain(frusta).chain(lens).collect();
                s.put_f32(all)
            }
            Err(e) => s.fail(e),
        }
    })
}

/// 検証用: パネルの y 行目（上から）の、左目の割合（RGB、f32 × 3 × 1080）を SDK の CPU 版で求める
#[unsafe(no_mangle)]
pub extern "C" fn weights_row(y: u32) -> i32 {
    with(|s| {
        let Some(frame) = s.view else { return 0 };
        let row: Vec<f32> = (0..PORTRAIT[0])
            .flat_map(|x| frame.optics.weights(LEFT + x, y).unwrap_or([f32::NAN; 3]))
            .collect();
        s.put_f32(row)
    })
}

/// 検証用: y 行目の左右の画（RGBA8、バッファの先頭から左・右の順）を SDK の CPU 版で合成し、
/// 続き（3 本目）に RGBA8 で書く
#[unsafe(no_mangle)]
pub extern "C" fn composite_row(y: u32) -> i32 {
    with(|s| {
        let Some(frame) = s.view else { return 0 };
        let (input, output) = s.buffer.split_at_mut(ROW * 2);
        let (left, right) = input.split_at(ROW);
        let rgb = |p: &[u8]| [p[0], p[1], p[2]].map(|v| f32::from(v) / 255.0);
        let pairs = left.chunks_exact(4).zip(right.chunks_exact(4));
        for (x, ((l, r), out)) in pairs.zip(output.chunks_exact_mut(4)).enumerate() {
            let c = frame.optics.composite(LEFT + x as u32, y, rgb(l), rgb(r));
            for (o, v) in out.iter_mut().zip(c) {
                *o = (v * 255.0).round() as u8;
            }
            out[3] = 255;
        }
        ROW as i32
    })
}
