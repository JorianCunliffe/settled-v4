import chrome from "@sparticuz/chromium";
const args = chrome.args.filter(
  (a) =>
    !a.includes("disable-web-security") &&
    !a.includes("disable-site-isolation"),
);
args.push(
  "--proxy-server=http://127.0.0.1:1",
  "--proxy-bypass-list=127.0.0.1;localhost",
  "--disable-background-networking",
);
console.log(await chrome.executablePath());
console.log(JSON.stringify(args));
