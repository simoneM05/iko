# Iko shell integration: see .zshenv. ZDOTDIR stays the user's from here on, so
# zsh itself finds their .zlogin and .zlogout.
if (( __iko_user_dir_set )); then ZDOTDIR=$__iko_user_dir; else unset ZDOTDIR; fi
# macOS' /etc/zshrc puts the history in ZDOTDIR, which was ours until now.
[[ ${HISTFILE-} == $__iko_dir/* ]] && HISTFILE=${ZDOTDIR:-$HOME}/.zsh_history
[[ -r ${ZDOTDIR:-$HOME}/.zshrc ]] && builtin source ${ZDOTDIR:-$HOME}/.zshrc
unset __iko_dir __iko_user_dir __iko_user_dir_set

# The mark zsh leaves after output without a final newline is for a prompt,
# and here the prompt is not shown.
(( ${+PROMPT_EOL_MARK} )) || PROMPT_EOL_MARK=''

# Text inside a mark: no control character and no separator.
__iko_escape() {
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
__iko_precmd() {
  local code=$? REPLY
  emulate -L zsh
  __iko_escape $PWD
  builtin print -rn -- $'\e]133;D;'$code$';iko='$__iko_nonce$'\a\e]633;P;Cwd='$REPLY$';iko='$__iko_nonce$'\a\e]133;A;iko='$__iko_nonce$'\a' >| $TTY
}

__iko_preexec() {
  local REPLY
  emulate -L zsh
  __iko_escape ${${1:-$3}[1,4000]}
  builtin print -rn -- $'\e]633;E;'$REPLY$';iko='$__iko_nonce$'\a\e]133;C;iko='$__iko_nonce$'\a' >| $TTY
}

# First to see the exit code, last to speak before the command's own output.
typeset -ga precmd_functions preexec_functions
precmd_functions=(__iko_precmd $precmd_functions)
preexec_functions+=(__iko_preexec)
