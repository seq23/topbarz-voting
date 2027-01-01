// Every word of copy on the rapper's page (/track), in ONE place: edit this object and nothing else.
//   The page's elements are empty in track.html and filled from here.
export const COPY = {
  // Scooter's words (31 Dec 2026): the headline, the line under it and the button.
  headline: "Your song is waiting.",
  intro: "Enter the unique code your host gave you to claim your recording.",
  codeLabel: "Your code",
  emailLabel: "Your email",
  go: "Find my song",
  // A song nobody signed up for: name, email and the NYE recording terms put this person on it.
  nameLabel: "Your name",
  claim: "Claim my song",
  notYou: "Not you? Claim it with your own name",
  needName: "Enter your name.",
  looking: "Looking it up",
  found: "Your track",
  download: "Download",
  another: "Enter another code",
  notFound: "No track with that code yet. Ask your engineer.",
  tooMany: "Too many tries. Give it a minute.",
  needCode: "Type the code your host gave you.",
  needEmail: "Enter your email.",
  badEmail: "That email does not look right. Check it and try again.",
  notAttached: "Enter the code with your email first.",
  you: "You are in as {email}",
  audioNone: "This track has no audio yet.",
  audioFailed: "The track did not load. Tap play to try again.",
  // The share (4 Oct 2026): the switch, the Share button and what it says, the artwork.
  publicLabel: "Make public",
  publicOff: "Only you can hear it. Switch it on to get a link you can share.",
  publicOn: "Anyone with the link can hear it.",
  publicFailed: "That did not save. Try again.",
  publicNote: "Recorded this with a group? Make sure you're all on the same page about sharing.",
  share: "Share",
  shareMessage: "I made a song at the Top Barz experience. Check it out:",
  copied: "Link copied",
  copyFailed: "Could not copy the link. Try again.",
  addArt: "Add artwork",
  changeArt: "Change artwork",
  artWorking: "Adding your artwork",
  artUnreadable: "That picture could not be read, try another",
  artFailed: "The artwork did not upload. Try again.",
  // The vote (4 Oct 2026): this person's own switch, and where the group stands. Share is anyone's
  // call; the vote is everyone's consent.
  voteLabel: "Count me in for the public vote",
  voteWaiting: "Vote: waiting on {n} of {total}",
  voteAll: "Everyone's in for the vote",
  voteOnlyYou: "Only you so far: the others enter the code with their own email",
  voteFailed: "That did not save. Try again.",
  // The holiday contest (17 Nov 2026, and Scooter's notes of 18 and 19 Nov), shown only while the
  // party is on. Anyone with the code and their email hears, downloads and sees who has access;
  // everyone on the song has the artwork, the title, the entry and Share.
  // The three buttons (Scooter, 19 Nov 2026: "small and square, not ovals. Labels: Download Song,
  // Share Song, and View Contest"). View Contest opens the voting page: every song entered that night.
  downloadSong: "Download Song",
  shareSong: "Share Song",
  viewContest: "View Contest",
  listenOnly: "You can hear and download this song.",
  accessOne: "{names} has access to this song.",
  accessMany: "{names} have access to this song.",
  // Uploaded with nobody on it yet (the team puts its people on it from the team page).
  accessNobody: "Nobody is on this song yet. If you recorded it, ask the Top Barz team to put you on it, then enter this code again.",
  youreOn: "You're on this song. Everyone on it can change the artwork, the title and the contest entry.",
  contestTitle: "Enter the contest",
  contestHelp: "This is for the whole song: anyone on it can enter it or withdraw it, for everyone on it.",
  contestBox: "Enter the contest. I agree to the",
  contestRules: "official rules",
  titleLabel: "Song title (its name in the vote)",
  titleSave: "Save title",
  titleSaved: "Title saved",
  contestEntered: "Entered by {who}: it's in the vote.",
  contestEnteredAt: "Entered by {who} at {time}: it's in the vote.",
  contestWithdrawn: "Withdrawn by {who} at {time}. Anyone on the song can enter it again, and its votes are kept.",
  contestNotYet: "Not entered yet.",
  contestSomeone: "someone on the song",
  // A song that cannot go in, said neutrally (Scooter, 18 Nov 2026: "No policy framing, and nothing
  // about who can or cannot enter once the real rules are set").
  testEntry: "This song was recorded as a test entry for this preview, so it is not eligible for the vote.",
  notEligible: "This song is not eligible for the vote.",
  contestClosed: "Voting has closed, so nothing changes now.",
  contestSignUp: "Sign up at the QR code first, with the same email you used here, then tick the box.",
  contestFailed: "That did not save. Try again.",
  contestPulled: "The team took this song out of the vote.",
  // The song owner's emailed code (9 Dec 2026): the code and an email find a song; hearing one that is
  // not in the contest yet, and every change, need the 6-digit code emailed to an address on the song.
  verifyTitle: "Is this your song?",
  verifyLocked: "To hear it, download it or change it, confirm it's you: we email a 6-digit code to {email}.",
  verifyOpen: "To change it (artwork, title, the contest, Share), confirm it's you: we email a 6-digit code to {email}.",
  verifySend: "Email me a code",
  verifySending: "Sending…",
  verifySent: "We sent a code to {email}. It works for {minutes} minutes.",
  verifyCodeLabel: "6-digit code",
  verifyGo: "Confirm",
  verifyChecking: "Checking…",
  verifyNeedCode: "Enter the 6 digits from the email.",
  verifyNotOn: "That email is not on this song. Use the email you signed up with, or ask the Top Barz team.",
  verifyFailed: "We could not send your code right now. Try again in a little while.",
  verifyFirst: "Confirm it's you first: we email you a code.",
  locked: "Only the people on this song can hear it until it is in the contest.",
};

// NYE at Dumbo House (30 Dec 2026): the same page with no contest. These replace their namesakes above.
export const NYE_COPY = {
  youreOn: "You're on this song. Everyone on it can change the artwork and share it.",
  verifyOpen: "To change it (artwork, Share), confirm it's you: we email a 6-digit code to {email}.",
  locked: "Only the people on this song can hear it.",
};
