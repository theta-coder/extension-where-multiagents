export function globToRegExp(glob: string): RegExp {
    const normalized = glob.replace(/\\/g, '/');
    let expression = '^';
    for (let i = 0; i < normalized.length; i++) {
        const char = normalized[i];
        if (char === '*' && normalized[i + 1] === '*') {
            i++;
            if (normalized[i + 1] === '/') {
                i++;
                expression += '(?:.*/)?';
            } else expression += '.*';
        } else if (char === '*') expression += '[^/]*';
        else if (char === '?') expression += '[^/]';
        else expression += char.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
    }
    return new RegExp(`${expression}$`, 'i');
}
