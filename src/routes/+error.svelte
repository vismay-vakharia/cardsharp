<script lang="ts">
	import { page } from '$app/state';
</script>

<h1>Error {page.status}</h1>
<pre class="warn">{page.error?.message}</pre>
