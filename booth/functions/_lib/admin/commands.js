// The fixed list of things headquarters can ask of a booth. None of them can keep a person inside: there is no lock command, no lock
// state, and open_door only ever opens.
export const COMMANDS = {
  reload: { label: "Reload the iPad app", confirm: true, disturbs: true, by: "ipad" },
  reset_session: { label: "Reset the current session", confirm: true, disturbs: true, by: "ipad" },
  play_test_sound: { label: "Play a test sound", confirm: false, disturbs: true, by: "ipad", empty_only: true },
  mic_test: { label: "Test the mic", confirm: false, disturbs: true, by: "ipad", empty_only: true },
  retry_uploads: { label: "Retry stuck uploads", confirm: false, disturbs: false, by: "ipad" },
  open_door: { label: "Open the door", confirm: true, disturbs: true, by: "server" },
  pause_sales: { label: "Pause sales", confirm: false, disturbs: false, by: "server" },
  resume_sales: { label: "Restart sales", confirm: false, disturbs: false, by: "server" },
};
export const COMMAND_MINUTES = 5; // an order nobody picked up in this long is failed, never replayed later

const CLEARS = { reload: ["offline", "slow_internet"], mic_test: ["mic_quiet"], retry_uploads: ["upload_stuck"], resume_sales: ["payment_failed"] };
export const clearedBy = (type) => CLEARS[type] || [];
// These have to be out of the way BEFORE the iPad tries, or the retry would hit the same wall.
export const clearsFirst = (type) => type === "retry_uploads";
