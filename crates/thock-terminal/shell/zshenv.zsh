# Iko shell integration. zsh reads this directory instead of the user's
# (ZDOTDIR); each file puts ZDOTDIR back and reads the user's own one, so
# prompts, aliases and plugins are exactly theirs. Nothing of theirs is changed.
typeset -g __iko_dir=$ZDOTDIR
if (( ${+IKO_USER_ZDOTDIR} )); then
  ZDOTDIR=$IKO_USER_ZDOTDIR
else
  unset ZDOTDIR
fi
typeset -g __iko_nonce=${IKO_SHELL_NONCE-}
# The programs started from here must see neither.
unset IKO_USER_ZDOTDIR IKO_SHELL_NONCE
[[ -r ${ZDOTDIR:-$HOME}/.zshenv ]] && builtin source ${ZDOTDIR:-$HOME}/.zshenv
if [[ -o interactive ]]; then
  # Their .zshenv may have chosen another ZDOTDIR.
  typeset -g __iko_user_dir_set=${+ZDOTDIR} __iko_user_dir=${ZDOTDIR-}
  ZDOTDIR=$__iko_dir
fi
