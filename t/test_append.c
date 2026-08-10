test_append() {
	# Verify that "git series append" adds patches to the end of a series.

	### Setup ###

	# Setup: create a git repo
	mkdir tmp && cd tmp
	GIT_AUTHOR_NAME='A' GIT_AUTHOR_EMAIL='a@example.com' \
	GIT_COMMITTER_NAME='C' GIT_COMMITTER_EMAIL='c@example.com' \
	git init -q

	# Setup: two commits
	git commit -q --allow-empty -m 'Initial'
	echo a >file
	git add file
	git commit -q -m 'Add file'
	git tag base

	# Setup: build a series
	git series start my-series
	echo a >file
	echo b >>file
	git add file
	git commit -q -m 'Second'
	git series record -q -m 'Add second patch'

	### Test ###

	# Append a patch and verify it is last
	echo b >file
	echo c >>file
	echo d >>file
	git add file
	git commit -q -m 'Third'
	git series append -q -m 'Add third patch'

	assert_equals "$(git series log -1 --oneline)" \
		"my-series[1]: Add third patch" \
		"git series log after append"
	assert_equals "$(git series log -1 --oneline base..my-series)" \
		"my-series[1]: Add third patch
my-series[0]: Add second patch" \
		"full log from base"
	assert_equals "$(git diff --stat base my-series)" \
		" file | 3 ++-
 1 file changed, 2 insertions(+), 1 deletion(-)" \
		"diff stat"
	assert_equals "$(git series list)" \
		"my-series" \
		"git series list"

	# Append to a versioned series and verify the next version
	echo c >file
	echo d >>file
	echo e >>file
	git add file
	git commit -q -m 'Fourth'
	git series append -q -m 'Add fourth patch'

	assert_equals "$(git series log -1 --oneline)" \
		"my-series[2]: Add fourth patch" \
		"version bump after second append"

	# Verify we're no longer at version 0 or 1
	version=$(git series log -1 --oneline | sed -n 's/my-series\[\([0-9]*\)\].*/\1/p')
	assert_equals "$version" "2" "series version after two appends"

	### Cleanup ###
	cd ..
	rm -rf tmp
}
