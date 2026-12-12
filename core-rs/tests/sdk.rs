//! ラッパーで書き直した部分が、SDK の元の実装と同じ動きをするかを Mac / Linux のネイティブで確かめる。
//!   cargo test --manifest-path core-rs/Cargo.toml
use elf_mn1_sdk::{Link, PanelPose, Transport, display, protocol::Frame};
use mn1_core::{Motion, Stabilizer, command, temperature_c};
use std::{
    collections::VecDeque,
    io,
    time::{Duration, Instant},
};

/// 送られた要求を記録し、決めた返事を返す
struct Recorder {
    sent: Vec<Vec<u8>>,
    replies: VecDeque<Vec<u8>>,
}
impl Transport for Recorder {
    fn write(&mut self, bytes: &[u8], _: Instant) -> io::Result<()> {
        self.sent.push(bytes.to_vec());
        Ok(())
    }
    fn read(&mut self, buf: &mut [u8], _: Instant) -> io::Result<usize> {
        let bytes = self.replies.pop_front().ok_or(io::ErrorKind::TimedOut)?;
        buf[..bytes.len()].copy_from_slice(&bytes);
        Ok(bytes.len())
    }
}

fn reply(item: u8, payload: &[u8]) -> Vec<u8> {
    let frame = Frame { group: 1, item, action: 0x41, payload: payload.to_vec() };
    frame.encode().unwrap()
}

#[test]
fn 要求のバイト列が_sdk_の_link_と同じ() {
    let mut replies = vec![
        reply(0x04, b"ELF-MN1\0\0\0\0\0\0"),
        reply(0x03, b"01.02.00\0"),
        reply(0x40, &[0]),
    ];
    replies.extend((0..5).map(|i| reply(0x3d, &[i; 128])));
    replies.extend([
        reply(0x09, &[0, 0x1a, 0x80]),
        reply(0x30, &[0]),
        reply(0x20, &[0xff]),
        reply(0x2f, &[0xff]),
    ]);
    let mut link = Link::new(Recorder { sent: vec![], replies: replies.into() });
    assert_eq!(link.product_name().unwrap(), "ELF-MN1");
    assert_eq!(link.firmware_version().unwrap(), "01.02.00");
    assert_eq!(link.panel_mode().unwrap(), 0);
    link.calibration().unwrap();
    let t = link.temperature().unwrap();
    assert_eq!(Some(t), temperature_c(&[0, 0x1a, 0x80]));
    link.tracking_status().unwrap();
    link.start_tracking().unwrap();
    link.stop_tracking().unwrap();

    let mut ours = vec![command(0x04, 0), command(0x03, 0), command(0x40, 0)];
    ours.extend((0..5).map(|page| command(0x3d, page)));
    ours.extend([0x09, 0x30, 0x20, 0x2f].map(|code| command(code, 0)));
    let ours: Vec<_> = ours.into_iter().map(Option::unwrap).collect();
    assert_eq!(ours, link.into_transport().sent);
}

#[test]
fn 確認済みでない要求は作れない() {
    let allowed = [0x03, 0x04, 0x09, 0x20, 0x2f, 0x30, 0x3d, 0x40];
    for code in 0..=0x1ff {
        assert_eq!(command(code, 0).is_some(), allowed.contains(&code), "{code:#x}");
    }
    assert!(command(0x3d, 5).is_none());
    // 書き込みはカメラの開始と停止だけ
    let writes = allowed.into_iter().filter(|&c| command(c, 0).unwrap()[5] != 0);
    assert_eq!(writes.collect::<Vec<_>>(), [0x20, 0x2f]);
}

#[test]
fn 氷点下の温度も_sdk_と同じ() {
    for raw in [[0, 0xff, 0x80], [1, 0x7f, 0xff], [2, 0x80, 0], [3, 0, 0x7f]] {
        let mut link = Link::new(Recorder { sent: vec![], replies: [reply(9, &raw)].into() });
        assert_eq!(Some(link.temperature().unwrap()), temperature_c(&raw));
    }
    assert!(temperature_c(&[0, 1]).is_none());
}

#[test]
fn 平滑化が_sdk_の_stabilizer_と同じ() {
    let (mut ours, mut sdk) = (Stabilizer::default(), display::Stabilizer::default());
    let start = Instant::now();
    let mut micros = 0u64;
    // 細かい揺れ、大きな動き、40 ms をまたぐ途切れ、同時刻を混ぜる。
    // ちょうど 41 ms は、秒（f64）の引き算の丸めでどちらにも転ぶので、すぐ両側を見る
    let gaps = [5_500, 5_600, 40_000, 40_999, 41_001, 80_000, 0, 5_500];
    for i in 0..2000u32 {
        micros += gaps[i as usize % gaps.len()];
        let t = i as f32;
        let jump = if i % 97 == 0 { 25.0 } else { 0.0 };
        let (x, y, z) = ((t * 0.7).sin() * 0.6 + jump, (t * 0.3).cos() * 2.0, 400.0 + (t * 0.9).sin());
        let half = 31.5 + (t * 0.5).sin() * 0.8;
        let pose = PanelPose { left_mm: [x - half, y, z], right_mm: [x + half, y + 0.4, z - 0.7], frame: i };
        let a = ours.update(pose, micros as f64 / 1e6);
        let b = sdk.update(pose, start + Duration::from_micros(micros));
        for (p, q) in a.left_mm.iter().chain(&a.right_mm).zip(b.left_mm.iter().chain(&b.right_mm)) {
            assert!((p - q).abs() < 1e-3, "{i}: {a:?} {b:?}");
        }
    }
}

// SDK の Motion は非公開で直接は呼べないので、SDK の display/live.rs にあるテストと同じ入力と期待値で確かめる
#[test]
fn 先読みが_sdk_のテストの期待値と同じ() {
    let mut m = Motion::default();
    let (at, lead) = (|ms: u32| f64::from(ms) / 1000., 0.022);
    for i in 0..4 {
        m.push(at(i * 6), i as f32 * 1.2);
    }
    assert!((m.shift(lead, at(18)) - 4.136).abs() < 0.01);
    assert_eq!(m.shift(lead, at(18 + 21)), 0.);
    assert_eq!(m.shift(0., at(18)), 0.);
    m.push(at(75), 150.);
    assert_eq!(m.shift(lead, at(75)), 0.);
    for i in 0..4 {
        m.push(at(100 + i * 6), 150. - i as f32 * 5.);
    }
    assert_eq!(m.shift(lead, at(118)), -12.);
}
