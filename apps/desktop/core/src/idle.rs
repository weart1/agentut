//! The window locks when nobody touches the computer for some time. Agents go on working: only what is on the screen is closed.

/// `last` is the last moment when somebody was at the computer.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Idle { pub last: i64, pub locked: bool }
impl Idle {
    /// Tells about the last touch. A gap between two touches counts as well: the computer could sleep, or the app could be closed.
    /// Zero minutes switch the lock off. Returns `true` when the window has just been locked.
    pub fn seen(&mut self, touched: i64, now: i64, minutes: u32) -> bool {
        if self.locked { return false; } let limit = i64::from(minutes) * 60_000; let touched = touched.clamp(self.last.min(now), now);
        if minutes > 0 && (now - touched >= limit || touched - self.last >= limit) { self.locked = true; return true; } self.last = touched; false
    }
    pub fn open(&mut self, now: i64) { self.last = now; self.locked = false; }
}

#[cfg(test)]
mod tests {
    use super::*;
    const MIN: i64 = 60_000;
    #[test]
    fn a_quiet_computer_locks_and_a_busy_one_does_not() {
        let mut i = Idle { last: 0, locked: false }; for m in 1..100 { assert!(!i.seen(m * MIN - 5_000, m * MIN, 15)); }
        assert!(!i.seen(i.last, 113 * MIN, 15)); assert!(i.seen(i.last, 114 * MIN, 15)); assert!(i.locked && !i.seen(115 * MIN, 115 * MIN, 15), "a touch does not open the lock"); i.open(116 * MIN); assert!(!i.locked && !i.seen(117 * MIN, 117 * MIN, 15));
    }
    #[test]
    fn a_sleep_or_a_closed_app_counts_as_absence() { let mut i = Idle { last: 0, locked: false }; assert!(i.seen(40 * MIN, 40 * MIN, 15), "the first touch after the sleep comes too late"); }
    #[test]
    fn the_lock_can_be_switched_off_and_a_clock_that_goes_back_does_not_confuse_it() {
        let mut i = Idle { last: 0, locked: false }; assert!(!i.seen(0, 900 * MIN, 0)); let mut i = Idle { last: 50 * MIN, locked: false }; assert!(!i.seen(10 * MIN, 20 * MIN, 15)); assert!(!i.seen(21 * MIN, 21 * MIN, 15));
    }
}
