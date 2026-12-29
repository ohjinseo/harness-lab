const handlePreserveConsecutiveUppercase = (decamelized, separator) => {
	// Lowercase all single uppercase characters. As we
	// want to preserve uppercase sequences, we cannot
	// simply lowercase the separated string at the end.
	// `data_For_USACounties` → `data_for_USACounties`
	decamelized = decamelized.replace(
		/((?<![\p{Uppercase_Letter}\d])[\p{Uppercase_Letter}\d](?![\p{Uppercase_Letter}\d]))/gu,
		$0 => $0.toLowerCase(),
	);

	// Remaining uppercase sequences will be separated from lowercase sequences.
	// `data_For_USACounties` → `data_for_USA_counties`
	// We anchor at the start of an uppercase run to avoid excessive backtracking on
	// long all-uppercase substrings followed by a non-lowercase character.
	return decamelized.replace(
		/(?<!\p{Uppercase_Letter})(\p{Uppercase_Letter}+)(\p{Uppercase_Letter}\p{Lowercase_Letter}+)/gu,
		(_, $1, $2) => $1 + separator + $2.toLowerCase(),
	);
};

export default function decamelize(
	text,
	{
		separator = '_',
		preserveConsecutiveUppercase = false,
	} = {},
) {
	if (!(typeof text === 'string' && typeof separator === 'string')) {
		throw new TypeError(
			'The `text` and `separator` arguments should be of type `string`',
		);
	}

	// Checking the second character is done later on. Therefore process shorter strings here.
	if (text.length < 2) {
		return preserveConsecutiveUppercase ? text : text.toLowerCase();
	}

	// Process each part before joining so separator characters cannot affect casing.
	const parts = text.split(/(?<=[\p{Lowercase_Letter}\d])(?=\p{Uppercase_Letter})/gu);

	if (preserveConsecutiveUppercase) {
		return parts.map(part => handlePreserveConsecutiveUppercase(part, separator)).join(separator);
	}

	// Split an uppercase sequence before the capital starting a lowercase word.
	// myURLstring → my_ur_lstring
	return parts
		.flatMap(part => part.split(/(?<=\p{Uppercase_Letter})(?=\p{Uppercase_Letter}\p{Lowercase_Letter})/gu))
		.map(part => part.toLowerCase())
		.join(separator);
}
