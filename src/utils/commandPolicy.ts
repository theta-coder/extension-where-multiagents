export interface SafeCommand {
    executable: string;
    args: string[];
    display: string;
}

const COMMANDS: Record<string, { executable: string; args: string[] }> = {
    'npm test': { executable: 'npm', args: ['test'] },
    'npm run build': { executable: 'npm', args: ['run', 'build'] },
    'npm run compile': { executable: 'npm', args: ['run', 'compile'] },
    'npm run lint': { executable: 'npm', args: ['run', 'lint'] },
    'npx tsc --noEmit': { executable: 'npx', args: ['tsc', '--noEmit'] },
    pytest: { executable: 'pytest', args: [] },
    'python -m pytest': { executable: 'python', args: ['-m', 'pytest'] },
    'dotnet test': { executable: 'dotnet', args: ['test'] },
    'cargo test': { executable: 'cargo', args: ['test'] },
    'go test ./...': { executable: 'go', args: ['test', './...'] },
};

export const ALLOWED_COMMANDS = Object.freeze(Object.keys(COMMANDS));

export function resolveSafeCommand(command: string, platform = process.platform): SafeCommand | undefined {
    const display = command.trim().replace(/\s+/g, ' ');
    const definition = COMMANDS[display];
    if (!definition) return undefined;
    const executable = platform === 'win32' && (definition.executable === 'npm' || definition.executable === 'npx')
        ? `${definition.executable}.cmd`
        : definition.executable;
    return { executable, args: [...definition.args], display };
}
