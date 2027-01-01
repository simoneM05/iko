# Kitsubi shell integration: see .zshenv. ZDOTDIR stays the user's from here on, so
# zsh itself finds their .zlogin and .zlogout.
if (( __kitsubi_user_dir_set )); then ZDOTDIR=$__kitsubi_user_dir; else unset ZDOTDIR; fi
# macOS' /etc/zshrc puts the history in ZDOTDIR, which was ours until now.
[[ ${HISTFILE-} == $__kitsubi_dir/* ]] && HISTFILE=${ZDOTDIR:-$HOME}/.zsh_history
[[ -r ${ZDOTDIR:-$HOME}/.zshrc ]] && builtin source ${ZDOTDIR:-$HOME}/.zshrc
unset __kitsubi_dir __kitsubi_user_dir __kitsubi_user_dir_set

# The mark zsh leaves after output without a final newline is for a prompt,
# and here the prompt is not shown.
(( ${+PROMPT_EOL_MARK} )) || PROMPT_EOL_MARK=''

# Text inside a mark: no control character and no separator.
__kitsubi_escape() {
  emulate -L zsh
  local v=$1
  v=${v//\\/\\\\}
  v=${v//;/\\x3b}
  v=${v//$'\n'/\\x0a}
  v=${v//$'\r'/\\x0d}
  v=${v//$'\e'/\\x1b}
  v=${v//$'\a'/\\x07}
  REPLY=$v
}

# The marks go to the terminal itself: a prompt theme may have redirected
# stdout while it starts (powerlevel10k's instant prompt).
__kitsubi_precmd() {
  local code=$? REPLY
  emulate -L zsh
  __kitsubi_escape $PWD
  builtin print -rn -- $'\e]133;D;'$code$';kitsubi='$__kitsubi_nonce$'\a\e]633;P;Cwd='$REPLY$';kitsubi='$__kitsubi_nonce$'\a\e]133;A;kitsubi='$__kitsubi_nonce$'\a' >| $TTY
}

__kitsubi_preexec() {
  local REPLY
  emulate -L zsh
  __kitsubi_escape ${${1:-$3}[1,4000]}
  builtin print -rn -- $'\e]633;E;'$REPLY$';kitsubi='$__kitsubi_nonce$'\a\e]133;C;kitsubi='$__kitsubi_nonce$'\a' >| $TTY
}

# First to see the exit code, last to speak before the command's own output.
typeset -ga precmd_functions preexec_functions
precmd_functions=(__kitsubi_precmd $precmd_functions)
preexec_functions+=(__kitsubi_preexec)
