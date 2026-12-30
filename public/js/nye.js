// The NYE landing (/; public/nye.html). The one thing it does: an old link to a song on the December 13
// voting page (/#<song>) is sent to where that page is now.
if (/^#[a-z0-9][a-z0-9-]*$/i.test(location.hash)) location.replace(`/holiday-party${location.hash}`);
