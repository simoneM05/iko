# Iko shell integration: run by fish --init-command, after the user's own
# config.fish. It only listens to fish's events.
set -g __iko_nonce $IKO_SHELL_NONCE
# The programs started from here must not see it.
set -e IKO_SHELL_NONCE

# Text inside a mark: no control character and no separator.
function __iko_escape
    string join '\x0a' -- (string split \n -- $argv[1] | string replace -a '\\' '\\\\' | string replace -a ';' '\x3b' | string replace -a \r '\x0d' | string replace -a \e '\x1b' | string replace -a \a '\x07')
end

function __iko_prompt --on-event fish_prompt
    printf '\e]633;P;Cwd=%s;iko=%s\a\e]133;A;iko=%s\a' (__iko_escape $PWD) $__iko_nonce $__iko_nonce
end

function __iko_preexec --on-event fish_preexec
    printf '\e]633;E;%s;iko=%s\a\e]133;C;iko=%s\a' (__iko_escape (string sub -l 4000 -- $argv[1] | string collect)) $__iko_nonce $__iko_nonce
end

function __iko_postexec --on-event fish_postexec
    printf '\e]133;D;%s;iko=%s\a' $status $__iko_nonce
end

# A line fish refuses to run: the error is printed and the line stays there.
function __iko_posterror --on-event fish_posterror
    printf '\e]133;D;2;iko=%s\a\e]133;A;iko=%s\a' $__iko_nonce $__iko_nonce
end
