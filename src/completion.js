const COMMANDS = ['doctor', 'setup', 'digest', 'incoming', 'affected', 'init', 'hook', 'completion', 'demo'];
const OPTIONS = ['--since', '--fix', '--yes', '--dry-run', '--json', '--markdown', '--all', '--quiet', '--exit-code', '--no-save', '--no-code-scan', '--no-color', '--scope', '--no-fetch', '--names', '--paths', '--force', '--hooks', '--ci', '--help', '--version'];

export function completionScript(shell) {
  if (shell === 'bash') {
    return `# catchup completion for bash. Add to ~/.bashrc:  eval "$(catchup completion bash)"
_catchup() {
  local cur prev
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  case "$prev" in
    hook) COMPREPLY=($(compgen -W "install uninstall" -- "$cur")); return ;;
    demo) COMPREPLY=($(compgen -W "digest doctor" -- "$cur")); return ;;
    completion) COMPREPLY=($(compgen -W "bash zsh fish" -- "$cur")); return ;;
    -C) COMPREPLY=($(compgen -d -- "$cur")); return ;;
  esac
  if [[ "$cur" == -* ]]; then
    COMPREPLY=($(compgen -W "${OPTIONS.join(' ')}" -- "$cur"))
  elif [[ $COMP_CWORD -eq 1 ]]; then
    COMPREPLY=($(compgen -W "${COMMANDS.join(' ')} $(git for-each-ref --format='%(refname:short)' refs/heads refs/remotes 2>/dev/null)" -- "$cur"))
  else
    COMPREPLY=($(compgen -W "$(git for-each-ref --format='%(refname:short)' refs/heads refs/remotes refs/tags 2>/dev/null)" -- "$cur"))
  fi
}
complete -F _catchup catchup git-catchup catchup-git
`;
  }
  if (shell === 'zsh') {
    return `#compdef catchup git-catchup catchup-git
# catchup completion for zsh. Add to ~/.zshrc:  eval "$(catchup completion zsh)"
_catchup() {
  local -a commands options refs
  commands=(${COMMANDS.map((c) => `'${c}'`).join(' ')})
  options=(${OPTIONS.map((o) => `'${o}'`).join(' ')})
  refs=(\${(f)"$(git for-each-ref --format='%(refname:short)' refs/heads refs/remotes refs/tags 2>/dev/null)"})
  case $words[2] in
    hook) _values 'action' install uninstall; return ;;
    demo) _values 'demo' digest doctor; return ;;
    completion) _values 'shell' bash zsh fish; return ;;
  esac
  if [[ $PREFIX == -* ]]; then
    compadd -a options
  elif (( CURRENT == 2 )); then
    compadd -a commands; compadd -a refs
  else
    compadd -a refs
  fi
}
compdef _catchup catchup git-catchup catchup-git
`;
  }
  if (shell === 'fish') {
    const lines = ['# catchup completion for fish. Save as ~/.config/fish/completions/catchup.fish', 'complete -c catchup -f'];
    for (const c of COMMANDS) lines.push(`complete -c catchup -n '__fish_use_subcommand' -a ${c}`);
    lines.push("complete -c catchup -n '__fish_seen_subcommand_from hook' -a 'install uninstall'");
    lines.push("complete -c catchup -n '__fish_seen_subcommand_from demo' -a 'digest doctor'");
    lines.push("complete -c catchup -n '__fish_seen_subcommand_from completion' -a 'bash zsh fish'");
    lines.push("complete -c catchup -a '(git for-each-ref --format=\"%(refname:short)\" refs/heads refs/remotes refs/tags 2>/dev/null)'");
    for (const o of OPTIONS) lines.push(`complete -c catchup -l ${o.slice(2)}`);
    return `${lines.join('\n')}\n`;
  }
  return null;
}
