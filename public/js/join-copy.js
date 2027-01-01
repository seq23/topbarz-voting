// Every word on the QR sign-up page (/join), in ONE place: edit this object and nothing else.
// Scooter's revision list (18 Nov 2026): "Each person signs up on their own - name, email, phone,
// city, Instagram - and holds one active place in line. No group setup on the guest side."
export const COPY = {
  headline: "Get in line for the booth",
  intro: "Sign up here and we text you when it is your turn, so you can wait inside where it is warm. Came with friends? Each of you signs up on your own phone: the team puts you in the booth together.",
  slotTitle: "Your details",
  nameLabel: "Name",
  phoneLabel: "Phone number (we text you when you're up)",
  emailLabel: "Email",
  cityLabel: "City",
  instagramLabel: "Instagram (optional)",
  // Scooter's final Guest Recording Terms (9 Dec 2026): the sign-up box reads, word for word, "I am 18 or
  // older. I have read and agree to the Top Barz guest recording terms, including the recording,
  // photo/video and marketing permissions described above." Required; when it was ticked, and which
  // terms, are kept with the sign-up. The terms are linked just above the box (termsLead).
  termsLead: "Read these before you record:",
  termsLink: "Top Barz x Google Flow Music Guest Recording Terms",
  agreeBefore: "I am 18 or older. I have read and agree to the ",
  agreeLink: "Top Barz guest recording terms",
  agreeAfter: ", including the recording, photo/video and marketing permissions described above.",
  needAgree: "Tick the box to confirm you are 18 or older and agree to the guest recording terms.",
  send: "Get in line",
  sending: "Signing you up…",
  needName: "Enter your name.",
  needPhone: "Enter a phone number we can text.",
  needEmail: "Enter an email address that works.",
  needCity: "Enter your city.",
  needAnswer: "Answer \"{label}\".",
  optional: "(optional)",
  failed: "That did not go through. Check the Wi-Fi and try again.",
  doneTitle: "You're in line",
  hello: "Hi {name}.",
  placeNow: "You're up! Head to the booth.",
  placeNext: "You're next. Stay close.",
  placeN: "You're number {n} in line.",
  placeUpload: "You're out of the booth. The engineer is saving your song now.",
  placeDone: "Your song is uploaded. Ask your engineer for its code to hear it, download it and enter it in the contest.",
  placeUnknown: "You're in line.",
  // The team took this person out of the waiting line (Scooter, 13 Dec 2026: "Remove from line").
  removedTitle: "You're out of the line",
  placeRemoved: "You're not in line right now. The team took you out of the line.",
  nextRemoved: "Ask the team at the booth, or get back in line.",
  // Under the place (Scooter, 13 Dec 2026): the Top Barz: Holiday Beats playlist on Flow Music, opened
  // only when tapped, in a new tab. The label can be reworded on /team; the address cannot.
  beatsButton: "Take me to the beats",
  beatsUrl: "https://www.flowmusic.app/playlist/3eb7e0a7-0777-4ede-88d2-9a0c9678b40e",
  // What happens next, under the place (never a silent block).
  nextWaiting: "Keep this page open: it updates by itself. We text you when it is your turn.",
  nextDone: "Want another go? One tap puts you back in line, with the details you gave.",
  again: "Get back in line",
  refreshFailed: "Could not refresh your place. It tries again by itself.",
  forget: "Not you? Start a new sign-up on this phone",
};

// NYE at Dumbo House (30 Dec 2026): these replace their namesakes above. The beats button is not shown
// (its playlist is a partner's), and the sign-up links the NYE recording terms (/nye-terms).
export const NYE_COPY = {
  // The top of the page (Scooter, 1 Jan 2027): the photo credit and the headline over the beats.
  pageHeadline: "Make a diss track to 2026",
  photoCredit: "Photos: Olufemi Yessoufou",
  intro: "Top Barz at Dumbo House, New Year's Eve. Sign up here and we text you when it is your turn. Came with friends? Each of you signs up on your own phone: the team puts you in the booth together.",
  termsLink: "Top Barz NYE Guest Recording Terms",
  placeDone: "Your song is uploaded. Ask your engineer for its code to hear it and download it.",
  newTerms: "New night, new recording terms. Fill this in again to get in line.",
};
