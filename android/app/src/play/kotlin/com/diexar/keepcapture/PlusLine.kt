package com.diexar.keepcapture

import androidx.annotation.StringRes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource

/** One line about JotDrop Plus. In words only: Google allows telling people where to upgrade, not sending them there. */
@Composable
internal fun PlusLine(@StringRes text: Int) = Text(stringResource(text), style = MaterialTheme.typography.bodySmall)
