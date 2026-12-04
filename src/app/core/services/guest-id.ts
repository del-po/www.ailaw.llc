// A visitor without a login: a random id kept in this browser, so the
// server can tell their requests apart (their chats, a guest order's code)
const GUEST_KEY = 'ailaw.guest';

export function guestId(): string {
  try {
    let id = localStorage.getItem(GUEST_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(GUEST_KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID(); // storage blocked: a new guest each visit
  }
}
