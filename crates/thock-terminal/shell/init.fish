# Kitsubi shell integration: run by fish --init-command, after the user's own
# config.fish. It only listens to fish's events.
set -g __kitsubi_nonce $KITSUBI_SHELL_NONCE
# The programs started from here must not see it.
set -e KITSUBI_SHELL_NONCE

# Text inside a mark: no control character and no separator.
function __kitsubi_escape
    string join '\x0a' -- (string split \n -- $argv[1] | string replace -a '\\' '\\\\' | string replace -a ';' '\x3b' | string replace -a \r '\x0d' | string replace -a \e '\x1b' | string replace -a \a '\x07')
end

function __kitsubi_prompt --on-event fish_prompt
    printf '\e]633;P;Cwd=%s;kitsubi=%s\a\e]133;A;kitsubi=%s\a' (__kitsubi_escape $PWD) $__kitsubi_nonce $__kitsubi_nonce
end

function __kitsubi_preexec --on-event fish_preexec
    printf '\e]633;E;%s;kitsubi=%s\a\e]133;C;kitsubi=%s\a' (__kitsubi_escape (string sub -l 4000 -- $argv[1] | string collect)) $__kitsubi_nonce $__kitsubi_nonce
end

function __kitsubi_postexec --on-event fish_postexec
    printf '\e]133;D;%s;kitsubi=%s\a' $status $__kitsubi_nonce
end

# A line fish refuses to run: the error is printed and the line stays there.
function __kitsubi_posterror --on-event fish_posterror
    printf '\e]133;D;2;kitsubi=%s\a\e]133;A;kitsubi=%s\a' $__kitsubi_nonce $__kitsubi_nonce
end
