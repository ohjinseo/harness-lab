/* eslint-disable no-control-regex */

export default function filenameReservedRegex() {
	return /[<>:"/\\|?*\u0000-\u001F]|[. ]$/g;
}

export function windowsReservedNameRegex() {
	return /^(?:con|prn|aux|nul|(?:com|lpt)[0-9¹²³]) *(?:\..*)?$/i;
}
